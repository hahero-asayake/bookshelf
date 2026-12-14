// 記事のスキ (イシュー#925)。配信 Worker (bookshelf-cdn.js) が記事のページを配る時 (MISS の道だけ) に、
// stats を1回読んで「スキ」のリンクと数を差し込む。D1 は読むだけ (書くのは hub の PUT /community/stars)。
// 鍵は target_type='article'・target_id='<siteId>/<publicId>'。
// 当てる所は「ブックマークする」の段落の頭 (bookmarks-page.js の BOOKMARK_PARA_HEAD) がちょうど1か所の時だけ。
// 当たらない (古い記事・プロフィールのページ)・名前や publicId の形が違う・既に在る時は素通し。
// 0・読めない時は数字を出さない (字は「スキ」だけ)。記事のページの CSP は変えない (ただのリンクと style 属性)。
import { BOOKMARK_PARA_HEAD } from './bookmarks-page.js';

export const LIKE_LINK_LABEL = 'スキ';
export const LIKE_READ_TIMEOUT_MS = 800;

const NAME_RE = /^[a-z0-9-]{3,30}$/;
const PUBLIC_ID_RE = /^[0-9A-Za-z]{10}$/;

const isCount = (n) => Number.isInteger(n) && n >= 0;

// 記事のスキの数。env.DB が無い・投げた・上限 (800ms) を越えた時は null (数なしで配る・配信は止めない)。
export async function readLikeCount(env, siteId, publicId, timeoutMs = LIKE_READ_TIMEOUT_MS) {
    if (!env || !env.DB || typeof env.DB.prepare !== 'function') return null;
    if (typeof siteId !== 'string' || !siteId || siteId.includes('/') || !PUBLIC_ID_RE.test(String(publicId || ''))) return null;
    let timer;
    try {
        const read = env.DB.prepare(`SELECT star_count FROM stats WHERE target_type = 'article' AND target_id = ?1`)
            .bind(`${siteId}/${publicId}`).first();
        const late = new Promise((res) => { timer = setTimeout(() => res(undefined), timeoutMs); });
        const r = await Promise.race([read, late]);
        if (r === undefined) return null;
        if (!r) return 0;
        const n = Number(r.star_count);
        return isCount(n) ? n : null;
    } catch {
        return null;
    } finally {
        clearTimeout(timer);
    }
}

export function withLikeLink(html, username, publicId, count) {
    if (typeof html !== 'string' || !html) return html;
    if (!NAME_RE.test(String(username || '')) || !PUBLIC_ID_RE.test(String(publicId || ''))) return html;
    if (html.includes('class="pp-like"')) return html;
    const at = html.indexOf(BOOKMARK_PARA_HEAD);
    if (at < 0 || html.indexOf(BOOKMARK_PARA_HEAD, at + 1) >= 0) return html;
    const num = isCount(count) && count > 0 ? `<span class="pp-like-n" style="margin-left:8px">${count}</span>` : '';
    const link = `<a class="pp-like" href="/like?add=${username}/${publicId}" rel="nofollow" style="display:inline-flex;align-items:center;min-height:44px;padding:0 18px;margin:0 12px 8px 0;border:1px solid currentColor;border-radius:22px;font-weight:600;text-decoration:none">${LIKE_LINK_LABEL}${num}</a>`;
    const end = at + BOOKMARK_PARA_HEAD.length;
    return html.slice(0, end) + link + html.slice(end);
}

// 数が変われば ETag も変わる (304 で古い数が残らない)。数なしは .lk1、数ありは .lk1-<数>。
export function likeEtag(etag, count) {
    const s = String(etag || '');
    const tag = isCount(count) ? `.lk1-${count}"` : '.lk1"';
    return /"$/.test(s) ? s.replace(/"$/, tag) : s;
}
