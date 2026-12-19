# js/vendor/

サードパーティ製ライブラリを、bookshelf のビルドレス方針 (ADR-001) に合わせてファイルとして同梱する場所。
CDN からの読込は使わない (Service Worker のオフライン動作・公開ビルド生成が壊れるため)。

## marked.umd.js

- 出典: npm `marked` v18.0.9 (`lib/marked.umd.js` の UMD ビルド)
- ライセンス: MIT (ファイル冒頭のコメントにも記載)
- 用途: `js/publish-article-generator.js` の文章ブロック / 長文メモ Markdown→HTML 変換 (S2, ADR-058)。
  `<script>` 読込でグローバル `marked` を公開する。アプリ内部の変換処理でのみ使用し、
  生成される公開 HTML 自体には同梱しない (CSP `script-src 'none'` とは無関係)。
- **1箇所だけ手を入れている**: UMD ラッパーの CJS/AMD 分岐を外し、常に `globalThis["marked"]` へ代入する形に
  単純化した (本体ロジックは無改変)。元の分岐のままだと vitest (vite-node) の ESM 変換環境で CJS 分岐
  (`module.exports=f()`) を通ってしまい、テストから `globalThis.marked` が見えなかったため。
- 更新: 新バージョンを使う場合は `npm pack marked@<version>` で取得し、`lib/marked.umd.js` を複製した上で
  同じラッパー書き換えを再適用すること。

## cally.js

- 出典: npm `cally` v0.10.1 (`dist/cally.js` の ESM ビルド・Web Components)
- ライセンス: MIT (Copyright 2024-present Nick Williams・ファイル冒頭のコメントにも記載)
- 用途: しぼり込みの「購入日」の範囲カレンダー (`<calendar-range>` + `<calendar-month>`・イシュー#982)。
  `<script type="module">` で読むと custom element を登録する (グローバルは公開しない)。
  色・余白は `css/bookshelf.css` の `#filter-popover calendar-*` で tokens を渡す (`::part`)。
- 本体は無改変 (冒頭の注記コメントだけ足した)。
- 更新: `npm pack cally@<version>` で取得し、`package/dist/cally.js` に同じ注記を付けて置き換える。

<details><summary>MIT License (cally)</summary>

```
Copyright 2024-present Nick Williams

Permission is hereby granted, free of charge, to any person obtaining a copy of this software and associated documentation files (the “Software”), to deal in the Software without restriction, including without limitation the rights to use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of the Software, and to permit persons to whom the Software is furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED “AS IS”, WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.
```

</details>
