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

// 入口の形の色と頭 (イシュー#913・ハヘロ決裁 2026-12-14 案J)。効くのは /top・紹介ページ (/about・/about/writing)・
// 通報の頁の3つだけ (各頁が HUB_CHROME_CSS の代わりにこれを入れる)。前の形 (top-page-v1.js) は HUB_CHROME_CSS のまま。
// 利用者の頁と記事の頁 (端末の生成器が作る頁) はこのファイルを読まない＝及ばない。
// 白い地・墨の字・題は明朝・押す物は墨 (ボタン) と濃い緑 (リンク)。頭と markup は hubHeaderHtml を共用し、CSS だけ替える。
export const HUB_ENTRY_COLORS = Object.freeze({
    bg: '#fff',
    surface: '#fff',
    fg: '#1c1c1a',
    sub: '#5c5c57',
    line: '#e4e2dc',
    soft: '#f6f5f1',
    accent: '#0b5c47',
    // 頭の部品の色 (イシュー#967・値は前の直書きのまま＝見た目は同じ): 墨のボタンの上の字・アイコンの丸の地・枠・メニューの影
    onFg: '#fff',
    avatar: '#9fb4a6',
    edge: '#c8c6bf',
    shadow: 'rgba(0,0,0,.12)'
});
export const HUB_ENTRY_MAX_WIDTH = 1040;
export const HUB_ENTRY_CSS = `:root { color-scheme: light; --hub-bg: ${HUB_ENTRY_COLORS.bg}; --hub-surface: ${HUB_ENTRY_COLORS.surface}; --hub-fg: ${HUB_ENTRY_COLORS.fg}; --hub-sub: ${HUB_ENTRY_COLORS.sub}; --hub-line: ${HUB_ENTRY_COLORS.line}; --hub-soft: ${HUB_ENTRY_COLORS.soft}; --hub-accent: ${HUB_ENTRY_COLORS.accent}; --hub-on-fg: ${HUB_ENTRY_COLORS.onFg}; --hub-avatar: ${HUB_ENTRY_COLORS.avatar}; --hub-edge: ${HUB_ENTRY_COLORS.edge}; --hub-shadow: ${HUB_ENTRY_COLORS.shadow}; --hub-max: ${HUB_ENTRY_MAX_WIDTH}px; --hub-serif: "Noto Serif JP", "Noto Serif CJK JP", "Hiragino Mincho ProN", "Yu Mincho", serif; }
  .hub-head { background: var(--hub-bg); border-bottom: 1px solid var(--hub-line); }
  .hub-head-in { max-width: var(--hub-max); margin: 0 auto; padding: 8px 16px; display: flex; align-items: center; justify-content: space-between; gap: 16px; }
  .hub-brand { font-family: var(--hub-serif); font-size: 18px; font-weight: 700; color: var(--hub-fg); text-decoration: none; min-height: 44px; display: inline-flex; align-items: center; }
  .hub-action { flex: 0 0 auto; min-height: 44px; display: inline-flex; align-items: center; padding: 0 16px; border-radius: 22px; background: var(--hub-fg); color: var(--hub-on-fg); font-size: 14px; font-weight: 600; text-decoration: none; }
  .hub-desc { max-width: var(--hub-max); margin: 0 auto; padding: 0 16px 8px; font-size: 14px; color: var(--hub-sub); }
  .hub-main { max-width: var(--hub-max); margin: 0 auto; padding: 24px 16px 48px; }`;

// 頭: 左にサービス名 (→ /top)、右にボタン 1つ。description は渡された時だけ、頭の下の別の行に出す。
// action の href は呼び手が決めた固定の値だけを渡す (利用者の入力を通さない)。
// lead (イシュー#954・/top のログインの入口): 呼び手が組んだ固定の HTML。渡された時だけ［lead］［ボタン］を .add-grp で包む
// (.add-grp の CSS は渡す呼び手が持つ)。渡さない呼び手の出力は今のまま。
export function hubHeaderHtml({ action = null, description = '', lead = '' } = {}) {
    const btn = action ? `<a class="hub-action" href="${esc(action.href)}">${esc(action.label)}</a>` : '';
    const right = lead ? `<span class="add-grp">${lead}${btn}</span>` : btn;
    const desc = String(description || '').trim();
    return `<header class="hub-head"><div class="hub-head-in"><a class="hub-brand" href="/top">${HUB_BRAND}</a>${right}</div>${desc ? `<p class="hub-desc">${esc(desc)}</p>` : ''}</header>`;
}
