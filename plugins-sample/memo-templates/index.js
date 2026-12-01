// memo-templates
//
// 新しく作る長文メモ (private/books/<ASIN>__<title>.md) の本文に、記事に載せやすい見出しのテンプレート (雛形) を入れる。
// registerBookMemoTemplate (属性プロバイダ・イシュー#818): コアが「長文メモがまだ無い本」の雛形を作る時にだけ build が呼ばれる。
// frontmatter (asin・title・authors・created・updated) はコアが付ける。ここが返すのは本文だけ。
//
// 見出しの並び (イシュー#818・ハヘロ 2026-12-01「長文メモのデフォルトテンプレートを作成するような形で残す」):
// - 旧版 (短文メモ欄への挿入ボタン5個) の中で公開に向く3つ (感想・要点・引用) を、読む人の順 (要点→感想→引用) にした。
// - `# 題名` は入れない。記事に載せると本ブロックが題名を出すため重ねない。一番浅い見出しを ## にそろえ、
//   記事側の見出しシフト (ADR-058 決定5) で記事の階層に合うようにする。

const BODY = `## 要点

## 感想

## 引用
`;

export function activate(api) {
    api.registerBookMemoTemplate({
        id: 'memo-templates',
        label: '読書メモ（記事向け）',
        build: () => BODY
    });
}
