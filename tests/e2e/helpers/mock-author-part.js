// 模擬: 記事のページを配る時に「書いた人の部分」を差し込む約束 (イシュー#896・#959・#1010)。gate-hub.js の fulfillSite が使う。
// アプリの生成器が置く印の中を、同じサイトの profile.json の部品と名前で埋める所だけを持つ。印の無い古いページは素通し。
// 本物のサーバと同じ入力で同じ出力になる事は、サーバの側の検査がこのファイルを読んで守る＝形を変える時は組で直す。
const SITE_NAME = 'Asayake Reads';   // 読む場の名前 (js/publish-article-generator.js の READS_SITE_NAME と同じ字)
const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
const unesc = (s) => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&');
const fill = (html, mark, inner) => html.replace(new RegExp(`<!--pp:${mark}-->[\\s\\S]*?<!--/pp:${mark}-->`), () => `<!--pp:${mark}-->${inner}<!--/pp:${mark}-->`);
const swap = (html, from, to) => html.replace(from, () => to);

// JSON-LD (記事の1つ) を書き換える。読めない時はそのまま
function editLd(html, edit) {
    return html.replace(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/, (whole, body) => {
        let data;
        try { data = JSON.parse(body); } catch (_) { return whole; }
        return edit(data) ? `<script type="application/ld+json">${JSON.stringify(data).replace(/</g, '\\u003c')}</script>` : whole;
    });
}

/** 部品を通すのは記事のページ (<publicId>/index.html) だけ */
export const isArticlePage = (path) => /^[^/]+\/index\.html$/.test(String(path || ''));

/** 記事のページ html に部品 profile ({ name, parts: { byline, authorBox } }) を差し込む。opts.userUrl = 利用者のページ */
export function applyAuthorPart(html, profile, opts = {}) {
    if (!html || !profile || typeof profile.name !== 'string' || !profile.name) return html;
    const name = esc(profile.name);
    const parts = profile.parts || {};
    const v2 = html.includes('<!--pp:v2-->');
    const baked = (html.match(/<meta property="og:site_name" content="([^"]*) の本棚">/) || [])[1];
    if (!v2 && (baked === undefined || !html.includes('<!--pp:'))) return html;
    let out = html;
    for (const mark of ['byline', 'authorBox']) if (parts[mark]) out = fill(out, mark, parts[mark]);
    if (v2) {   // 名前を焼いていないページ: 頭・題・©・JSON-LD の author を足す
        out = fill(out, 'head', `<meta property="og:site_name" content="${SITE_NAME}">`);
        out = fill(out, 'name', name);
        out = out.replace(/<title>([^<]*)<\/title>/, (_, title) => `<title>${title} — ${name}</title>`);
        return editLd(out, (d) => {
            if (d['@type'] !== 'Article' || d.author) return false;
            const url = opts.userUrl || (d.url ? new URL('../', d.url).href : '');
            d.author = { '@type': 'Person', name: profile.name, ...(url ? { url } : {}) };
            return true;
        });
    }
    // 名前を焼いたページ: 焼いた名前を今の名前に替える
    out = swap(out, `<meta property="og:site_name" content="${baked} の本棚">`, `<meta property="og:site_name" content="${SITE_NAME}">`);
    out = swap(out, ` — ${baked}</title>`, ` — ${name}</title>`);
    for (const attr of ['property="og:description"', 'name="description"', 'name="twitter:description"']) {
        out = swap(out, `<meta ${attr} content="${baked} の本棚">`, `<meta ${attr} content="${name} の本棚">`);
    }
    out = out.replace(/(<p class="pub-rights">© \d{4} )([^　<]*)(　)/, (whole, a, n, b) => (n === baked ? `${a}${name}${b}` : whole));
    return editLd(out, (d) => {
        if (!d.author) return false;
        d.author.name = profile.name;
        if (d.description === `${unesc(baked)} の本棚`) d.description = `${profile.name} の本棚`;
        return true;
    });
}
