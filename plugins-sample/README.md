# bookshelf プラグインサンプル

標準同梱の5機能と、ウィジェットパッケージの核となる `reading-goal` の実装（本体コアには組み込まれず、プラグイン機構の上で動く）。
プラグインAPI（registerCommand / registerWidget / registerDetailSection / injectCSS /
registerBookFilter / registerBookMemoTemplate / イベント）の実例でもある。

## 収録プラグイン一覧

| id | 使う拡張点 | 説明 |
|---|---|---|
| [author-grouping](author-grouping/) | **registerDetailSection** | 本詳細に「この著者の他の蔵書」 |
| [dark-theme](dark-theme/) | **injectCSS** + command | CSS 変数を上書きして暗色テーマに |
| [highlights-builtin](highlights-builtin/) | **registerDetailSection** | 本詳細ペインに Kindle ハイライトを表示（データの無い本では節を出さない） |
| [series-grouping](series-grouping/) | **registerBookFilter** + **registerActiveFilter** | シリーズの第2巻以降を折りたたむ。属性プロバイダで「フィルタ中」を申告し、0件時の空状態・解除導線を正す |
| [memo-templates](memo-templates/) | **registerBookMemoTemplate** + **registerSettings** | 長文メモのテンプレートを作って選ぶ（最初は要点・感想・引用）。一覧は同期する設定（pluginConfig）に置く |
| [reading-goal](reading-goal/) | **registerWidget** | 年間読書目標と進捗バー（★4以上・今年取得を読了とみなす） |

> `author-grouping` / `dark-theme` / `highlights-builtin` / `series-grouping` / `memo-templates` の5個は
> 標準機能として同期フォルダ初期化時に自動配置され、消しても次回起動で復元される（無効化は可能）。
> `reading-goal` はウィジェットパッケージの核として同梱。

## 作り方・API・イベント

プラグインの作り方、manifest.json の項目、API、イベント、配り方は [docs/plugin-dev.md](../docs/plugin-dev.md)（プラグイン開発者向けガイド）にまとめています。このフォルダの各 `index.js` は、ガイドの API だけで書いた動く実例です。
