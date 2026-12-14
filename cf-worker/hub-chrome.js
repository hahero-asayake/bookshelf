// ハブの Worker が描く頁の共通の物 (イシュー#814・P05/P08): 色の名前・本体の最大幅・頭。
// 使う頁: /top (top-page.js)・通報の頁 (step5)。利用者の頁と記事の頁 (端末の生成器が作る頁) には付けない。
// 色の値は #808 までの /top の値のまま (値を変える時はここだけを直す)。
// 頭の説明の文 (description) は置き場だけ。文言は #344 の持ち物＝今は誰も渡さない
// (top-page.js の PROVISIONAL_DESCRIPTION は meta の説明で、ここへは渡さない)。

export const HUB_COLORS = Object.freeze({
    bg: '#f6f6f8',
    surface: '#fff',
    fg: '#1a1a1a',
    line: '#e3e3e6',
    accent: '#3d52ff'
});

export const HUB_MAX_WIDTH = 1080;
export const HUB_BRAND = 'AsayakeBookshelf';

// /top の頭の右のボタン (アプリへ)
export const HUB_ACTION_MAKE = Object.freeze({ label: '自分の本棚を作る', href: 'https://asayake.org/bookshelf/' });
// /top・紹介ページの頭の右のボタン (イシュー#913・行き先は同じアプリ)。HUB_ACTION_MAKE は前の形 (top-page-v1.js) が使う
export const HUB_ACTION_WRITE = Object.freeze({ label: '記事を書く', href: 'https://asayake.org/bookshelf/' });

function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

// :root の色の名前と、頭・本体の箱の CSS。各頁の <style> の先頭に入れる。
export const HUB_CHROME_CSS = `:root { color-scheme: light; --hub-bg: ${HUB_COLORS.bg}; --hub-surface: ${HUB_COLORS.surface}; --hub-fg: ${HUB_COLORS.fg}; --hub-line: ${HUB_COLORS.line}; --hub-accent: ${HUB_COLORS.accent}; --hub-max: ${HUB_MAX_WIDTH}px; }
  .hub-head { background: var(--hub-surface); border-bottom: 1px solid var(--hub-line); }
  .hub-head-in { max-width: var(--hub-max); margin: 0 auto; padding: 8px 14px; display: flex; align-items: center; justify-content: space-between; gap: 12px; }
  .hub-brand { font-size: 16px; font-weight: 700; color: var(--hub-fg); text-decoration: none; min-height: 44px; display: inline-flex; align-items: center; }
  .hub-action { flex: 0 0 auto; min-height: 44px; display: inline-flex; align-items: center; padding: 0 16px; border-radius: 8px; background: var(--hub-accent); color: #fff; font-size: 14px; font-weight: 600; text-decoration: none; }
  .hub-desc { max-width: var(--hub-max); margin: 0 auto; padding: 0 14px 8px; font-size: 14px; color: #444; }
  .hub-main { max-width: var(--hub-max); margin: 0 auto; padding: 16px 14px 40px; }`;

// 頭: 左にサービス名 (→ /top)、右にボタン 1つ。description は渡された時だけ、頭の下の別の行に出す。
// action の href は呼び手が決めた固定の値だけを渡す (利用者の入力を通さない)。
export function hubHeaderHtml({ action = null, description = '' } = {}) {
    const btn = action ? `<a class="hub-action" href="${esc(action.href)}">${esc(action.label)}</a>` : '';
    const desc = String(description || '').trim();
    return `<header class="hub-head"><div class="hub-head-in"><a class="hub-brand" href="/top">${HUB_BRAND}</a>${btn}</div>${desc ? `<p class="hub-desc">${esc(desc)}</p>` : ''}</header>`;
}
