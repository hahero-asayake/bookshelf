// article-colors の古い版の見本 (イシュー#1040 の E2E 用)。金の3色だけを足す。
export function activate(api) {
    api.registerArticleColor({ id: 'gold-dark', label: '金・黒地' });
    api.registerArticleColor({ id: 'gold-white', label: '金・白地' });
    api.registerArticleColor({ id: 'gold-comp', label: '金・色地' });
}
