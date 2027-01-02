// article-colors
//
// 記事エディタの「見た目」の配色に、金・水色・ライム・ローズ × 黒地・白地・薄い色の地 の12色を registerArticleColor で足す。
// 足すのは「一覧に並んで選べる」事だけ。色の値と名前はアプリの本体が持つので、このプラグインを切っても、
// 今ある記事の色は変わらない (新しく選べなくなるだけ)。
// 名前はアプリの本体 (js/screens/article-editor.js の COLOR_LABELS) と同じ字にそろえる。
// 並びは、この順のまま一覧に出る。swatch は差し色の見本。

export const COLORS = [
    { id: 'gold-dark', label: '金・黒地', swatch: '#c99a3a' },
    { id: 'gold-white', label: '金・白地', swatch: '#906e28' },
    { id: 'gold-comp', label: '金・薄青地', swatch: '#7b5e22' },
    { id: 'aqua-dark', label: '水色・黒地', swatch: '#6fb2e6' },
    { id: 'aqua-white', label: '水色・白地', swatch: '#2177bb' },
    { id: 'aqua-comp', label: '水色・ベージュ地', swatch: '#1c69a5' },
    { id: 'lime-dark', label: 'ライム・黒地', swatch: '#8fd15a' },
    { id: 'lime-white', label: 'ライム・白地', swatch: '#4d8024' },
    { id: 'lime-comp', label: 'ライム・薄紫地', swatch: '#416c1e' },
    { id: 'rose-dark', label: 'ローズ・黒地', swatch: '#e37fa0' },
    { id: 'rose-white', label: 'ローズ・白地', swatch: '#d23368' },
    { id: 'rose-comp', label: 'ローズ・薄緑地', swatch: '#c32a5d' }
];

export function activate(api) {
    // 口の無い古い版のアプリでは何もしない。12色を自分で持つ版のアプリでは null が返る (登録されないだけ)
    if (typeof api.registerArticleColor !== 'function') return;
    for (const color of COLORS) api.registerArticleColor(color);
}
