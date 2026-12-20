// 記事のページの上の「Asayake Reads」の帯 (イシュー#1005・ハヘロ決裁 2026-12-20「5」)。
// 配る時に差し込む (generator に焼かない) 理由:
//   - 既に公開した記事にも、公開し直さずに出る (R2 の HTML はそのまま・帯だけ足して配る)。
//   - generator の出力は GitHub 等ハブ以外の送り先にも出る＝「Asayake Reads」へ戻る帯はハブで配る時だけ要る。
//   - 呼び名が変わっても cf-worker だけ直せば全記事に効く。
// script 無しのリンク1本 (/top へ)・書いた人の記事の CSP (script 無し・style は inline 可) のまま。色は記事のテーマの変数。
import { HUB_BRAND, HUB_ACTION_WRITE, HUB_APP_NAME, HUB_APP_ENTRY_DESC } from './hub-chrome.js';

// 帯の字は読む場の名前 HUB_BRAND (ADR-238・#1006)＝頭のサービス名・og:site_name と同じ1か所から読む
export const READS_BAND_LABEL = HUB_BRAND;
export const READS_BAND_HEAD = '<div class="pp-band"';
const SERIF = "'Noto Serif JP','Noto Serif CJK JP','Hiragino Mincho ProN','Yu Mincho',serif";
// 右にアプリへの「記事を書く」(イシュー#1009・ハヘロ決裁 案B)。行き先と字は読む場の頭のボタン HUB_ACTION_WRITE と同じ。
const BAND_BTN_STYLE = 'flex:0 0 auto;display:inline-flex;align-items:center;min-height:44px;padding:0 16px;border-radius:22px;background:var(--txt);color:var(--bg);font-size:14px;font-weight:600;text-decoration:none';
export const READS_BAND_HTML = `${READS_BAND_HEAD} style="background:var(--surface);border-bottom:1px solid var(--line)">`
    + '<div class="pp-band-in" style="max-width:860px;margin:0 auto;padding:8px 24px;display:flex;align-items:center;justify-content:space-between;gap:16px">'
    + `<a class="pp-band-brand" href="/top" style="display:inline-flex;align-items:center;min-height:44px;font-family:${SERIF};font-size:18px;font-weight:700;color:var(--txt);text-decoration:none">${READS_BAND_LABEL}</a>`
    + `<a class="pp-band-write" href="${HUB_ACTION_WRITE.href}" style="${BAND_BTN_STYLE}">${HUB_ACTION_WRITE.label}</a>`
    + '</div></div>';

// <body ...> の直後に1回だけ差し込む。body の開きが1つでない・既に在る時は素通し。
export function withReadsBand(html) {
    if (typeof html !== 'string' || !html || html.includes(READS_BAND_HEAD)) return html;
    const m = html.match(/<body\b[^>]*>/gi);
    if (!m || m.length !== 1) return html;
    const at = html.search(/<body\b[^>]*>/i) + m[0].length;
    return html.slice(0, at) + READS_BAND_HTML + html.slice(at);
}

// 帯の有無で ETag を分ける (帯の無い古い写しで 304 を返さない)。
export function readsBandEtag(etag) {
    const s = String(etag || '');
    return /"$/.test(s) ? s.replace(/"$/, '.rb2"') : s;
}

// 記事の下のアプリへの入口の行 (イシュー#1009・ハヘロ決裁 案B)。読む場の頁の部品 hubAppEntryHtml (hub-chrome.js) と同じ字・形を、
// 記事のテーマの変数 (--line・--surface・--txt・--sub・--bg) と inline style で組む (記事の CSS は書いた人の物＝class の CSS は当たらない)。
// 記事の終わり (</article> の直前・#979 の枠の後) に1回だけ。generator の足元 (pub-footer・Powered by) は触らない。script 無し。
export const APP_ENTRY_HEAD = '<aside class="rd-entry"';
const APP_ENTRY_STYLE = 'display:flex;align-items:center;justify-content:space-between;gap:16px;margin:24px 0 0;padding:16px;border:1px solid var(--line);border-radius:12px;background:var(--surface)';
export const APP_ENTRY_HTML = `${APP_ENTRY_HEAD} aria-label="${HUB_APP_NAME} の案内" style="${APP_ENTRY_STYLE}">`
    + '<div class="rd-entry-tx">'
    + `<p class="rd-entry-t" style="font-size:16px;font-weight:700;line-height:1.5;margin:0;color:var(--txt)">${HUB_APP_NAME}</p>`
    + `<p class="rd-entry-d" style="font-size:14px;line-height:1.5;margin:4px 0 0;color:var(--sub)">${HUB_APP_ENTRY_DESC}</p>`
    + '</div>'
    + `<a class="rd-entry-a" href="${HUB_ACTION_WRITE.href}" style="${BAND_BTN_STYLE}">${HUB_ACTION_WRITE.label}</a>`
    + '</aside>\n';
const ARTICLE_END_RE = /<\/article>(\s*)<footer class="pub-footer">/g;
export function withAppEntry(html) {
    if (typeof html !== 'string' || !html || html.includes(APP_ENTRY_HEAD)) return html;
    const hits = html.match(ARTICLE_END_RE);
    if (!hits || hits.length !== 1) return html;
    return html.replace(ARTICLE_END_RE, (m, sp) => `${APP_ENTRY_HTML}</article>${sp}<footer class="pub-footer">`);
}
export function appEntryEtag(etag) {
    const s = String(etag || '');
    return /"$/.test(s) ? s.replace(/"$/, '.ae1"') : s;
}
