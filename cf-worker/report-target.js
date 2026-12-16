// 通報の頁 (/report) に出す「対象の名前」を引く (イシュー#862)。読むだけ＝KV・D1 へ書かない。
//
// 利用者の頁 (/<名前>/)       → { owner }        KV uname:<名前> → D1 profiles (status='active') の display_name
// 記事 (/<名前>/<10桁>/)      → { title, owner } D1 sites (url 一致・公開中＝article-pub.js の liveArticleCond・#958) と、同じ LEFT JOIN の display_name
//
// 決まり:
//   - 隠した人 (profiles.status が active でない) の表示名は出さない (/top と同じ)。表示名が無い・空なら URL の名前。
//   - 引けない (KV に無い・退会の墓標・索引に無い) は null ＝頁は名前の行なしで出す (今までの形)。
//   - 例外は握って null (名前が引けなくても頁は必ず出す)。
//   - uid は返さない (HTML に出さない)。値のエスケープは描く側 (report-page.js の esc) が行う。

import { liveArticleCond } from './article-pub.js';

const NAME_RE = /^https:\/\/bookshelf\.asayake\.org\/([a-z0-9-]{3,30})\//;
export const REPORT_TITLE_MAX = 80;

const clean = (v) => String(v == null ? '' : v).trim();

export async function lookupReportTarget(env, target, kind) {
    try {
        if (kind !== 'article' && kind !== 'profile') return null;
        const m = NAME_RE.exec(String(target || ''));
        if (!m) return null;
        const uname = m[1];
        if (kind === 'profile') {
            if (!env || !env.KV) return null;
            const rec = await env.KV.get(`uname:${uname}`, 'json');
            if (!rec || rec.tombstone || !rec.uid) return null;
            let name = '';
            if (env.DB) {
                const row = await env.DB.prepare(`SELECT display_name FROM profiles WHERE uid = ?1 AND status = 'active'`).bind(rec.uid).first();
                name = clean(row && row.display_name);
            }
            return { owner: name || uname };
        }
        if (!env || !env.DB) return null;
        const row = await env.DB.prepare(
            `SELECT s.title, p.display_name AS author_name FROM sites s LEFT JOIN profiles p ON p.uid = s.uid AND p.status = 'active' WHERE s.url = ?1 AND ${liveArticleCond('s')} LIMIT 1`
        ).bind(String(target)).first();
        if (!row) return null;
        const chars = Array.from(clean(row.title));
        const title = chars.length > REPORT_TITLE_MAX ? chars.slice(0, REPORT_TITLE_MAX).join('') + '…' : chars.join('');
        return { title: title || null, owner: clean(row.author_name) || uname };
    } catch (_) {
        return null;
    }
}
