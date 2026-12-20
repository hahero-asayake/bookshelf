// 記事のページの上の「Asayake Reads」の帯 (イシュー#1005・ハヘロ決裁 2026-12-20「5」)。
// 配る時に差し込む (generator に焼かない) 理由:
//   - 既に公開した記事にも、公開し直さずに出る (R2 の HTML はそのまま・帯だけ足して配る)。
//   - generator の出力は GitHub 等ハブ以外の送り先にも出る＝「Asayake Reads」へ戻る帯はハブで配る時だけ要る。
//   - 呼び名が変わっても cf-worker だけ直せば全記事に効く。
// script 無しのリンク1本 (/top へ)・書いた人の記事の CSP (script 無し・style は inline 可) のまま。色は記事のテーマの変数。
import { HUB_BRAND } from './hub-chrome.js';

// 帯の字は読む場の名前 HUB_BRAND (ADR-238・#1006)＝頭のサービス名・og:site_name と同じ1か所から読む
export const READS_BAND_LABEL = HUB_BRAND;
export const READS_BAND_HEAD = '<div class="pp-band"';
const SERIF = "'Noto Serif JP','Noto Serif CJK JP','Hiragino Mincho ProN','Yu Mincho',serif";
export const READS_BAND_HTML = `${READS_BAND_HEAD} style="background:var(--surface);border-bottom:1px solid var(--line)">`
    + '<div style="max-width:860px;margin:0 auto;padding:0 24px">'
    + `<a class="pp-band-brand" href="/top" style="display:inline-flex;align-items:center;min-height:44px;font-family:${SERIF};font-size:18px;font-weight:700;color:var(--txt);text-decoration:none">${READS_BAND_LABEL}</a>`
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
    return /"$/.test(s) ? s.replace(/"$/, '.rb1"') : s;
}
