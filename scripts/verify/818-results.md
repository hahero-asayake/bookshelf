# #818 メモテンプレート（memo-templates）を「長文メモの既定のテンプレート」に作り直す — 記録

設計: vault 08 ADR-193（ADR-059 追補から指す）・05 差し込み口の3類型／フック登録／標準の表・07 標準同梱プラグインの確定（L492・L512 の後に ✅）。手引き `docs/plugin-dev.md`・`plugins-sample/README.md`。

出どころ: #809 でハヘロ「1は長文メモのデフォルトテンプレートを作成するような形で残す」（2026-12-01 08:16）。

## 口の形（コア・step1 8af93648）

- `api.registerBookMemoTemplate({ id, label?, build })` / `api.removeBookMemoTemplate(id)`。類型は**属性プロバイダ**（ADR-041/042）＝コアが判断の時に登録へ逆問い合わせする。`registerActiveFilter` と同じ類型。
- コアの入口は `BookshelfPluginAPI.getBookMemoTemplateBody(book)`。呼ぶのは新しい長文メモを作る2か所だけ：
  - アプリ内エディタ `js/screens/book-detail.js`（`buildBookMemoTemplate(book, this.pluginAPI?.getBookMemoTemplateBody?.(book))`）
  - 外部エディタ `js/bookshelf.js` の `openOrCreateBookMemo`（`bookMemoExists` が false の時だけ）
- `build(book)` は同期で本文の文字列を返す（`book` は写し）。例外は console.error、Promise と文字列以外は console.warn で、どちらも次へ進む。空白だけも次へ。
- **frontmatter（ADR-024）はコアが持つ**。プラグインが返した frontmatter は `splitFrontmatter` で捨てる。本文は trim してから、`BookshelfStorage.buildBookMemoTemplate(book, body)` が `# 題名` の代わりに入れる（末尾に改行を1つ足す）。body が無い時は今までと同じ文字列。
- 無効化（unregisterPlugin）で登録は外れる＝コアの雛形 `# 題名` に戻る。
- 設定の分類バッジに `memo`（長文メモ・notebook-pen）を足した。

## 選び方（②決定・案A）

- 選ぶ UI は作らない。プラグインの id → テンプレートの id の辞書順に並べ、本文を返した最初の1つを使う。全部ダメなら null＝コアの雛形。
- 採らなかった案：案B（設定の「長文メモ」の節に選ぶ欄）＝コアの UI・保存・承認が増え、今は選択肢が1つ。登録の形 `{id, label, build}` は後で案Bを足しても変わらない。案C（開いた時に選ぶ面）＝毎回手数が増え、外部エディタの道は先にファイルを書くので挟めない。

## 中身（step2 96660505）

- memo-templates 0.3.0：`## 要点`・`## 感想`・`## 引用`（各見出しの後に空行1つ）。`# 題名` は入れない＝記事の本ブロックが題名を出すため重ねない。一番浅い見出しを `##` にそろえ、ADR-058 決定5 の見出しシフトに合わせた（publishStyles は ADR-058 で白紙）。
- 短文メモ欄へ挿入するボタン5個・injectCSS・pickTextarea はやめた。manifest は categories `["memo"]`・icon `notebook-pen`。
- 相乗り：highlights-builtin 0.2.1 は、データの無い本・読めない時・0件・例外で host を空にする（`.plugin-detail-section:empty{display:none}` で枠ごと消える）。読み込み中の表示も出さない。

## 試験

- 単体 `tests/unit/plugin-book-memo-template-818.test.js`（19本）：登録・同じ id・unregister・分類 memo・辞書順・例外/Promise/空/frontmatter だけ・storage の3点・経路2つ（外部エディタ＝writeBookMemo に渡る中身、アプリ内＝ボタンを押した textarea）。呼ぶ所2つを戻すと2本が赤くなることを確かめた。
- E2E `tests/e2e/memo-template-818.spec.js`（6本・chromium と webkit iPhone 13）。起動の読込から通す。
  1. 長文メモの無い本で見出し3つが入る・本の詳細に `.mt-btn`／「+ 感想」が無い
  2. 保存すると `private/books/B0PS000004__別の本.md` に frontmatter と見出しと足した行が届く
  3. 無効で `# 別の本` に戻る（disabledPlugins で起動・設定の一覧のトグル）
  4. 既存の長文メモは自分の文のまま（キャンセルで閉じると書き込み0件）
  5. v0.2.0（`.seed` 無し・`tests/fixtures/plugins/memo-templates-0.2.0/`）→「更新あり」→ 更新する → 再読込なしでボタンが消えテンプレートが入る
  6. ハイライトの節が出ない（空の文・「読み込み中…」も出ない）
- 書き換え：`standard-plugins-809.spec.js`（memo-templates の1本・highlights の末尾）・`plugin-contract-809.spec.js`（probe に registerBookMemoTemplate）。

## 届け方

- 新しい仕組みは足していない。配った先（ハヘロの本番を含む）は ADR-191（#815）の「更新あり → 更新する」（sha256 で判定）で届く。E2E の5で通した。

## 変えなかった物

- `STANDARD_PLUGIN_IDS`（標準5個のまま）。
- ハヘロの保存先には書いていない。
- コアの「完了」が変更なしでも長文メモを書き直す動き（`_bookMemoFsDone`）。
- 中身の無い見出しが記事にそのまま出る件（公開の側の直し・このイシューの外）。
