# bookshelf プラグインサンプル

標準同梱の機能の実装（本体コアには組み込まれず、プラグイン機構の上で動く）。
プラグインAPI（registerCommand / registerWidget / registerDetailSection / injectCSS /
registerBookFilter / registerBookMemoTemplate / イベント）の実例でもある。

## 収録プラグイン一覧

| id | 使う拡張点 | 説明 |
|---|---|---|
| [author-grouping](author-grouping/) | **registerDetailSection** | 本詳細に「この著者の他の蔵書」 |
| [dark-theme](dark-theme/) | **injectCSS** + command | CSS 変数を上書きして暗色テーマに |
| [highlights-builtin](highlights-builtin/) | **registerDetailSection** | 本詳細ペインに Kindle ハイライトを表示（データの無い本では節を出さない） |
| [series-grouping](series-grouping/) | **registerBookFilter** + **registerActiveFilter** | シリーズの第2巻以降を折りたたむ。属性プロバイダで「フィルタ中」を申告し、0件時の空状態・解除導線を正す |
| [memo-templates](memo-templates/) | **registerBookMemoTemplate** + **registerSettings** | 読書ノートのテンプレートを作って選ぶ（最初は要点・感想・引用）。一覧は同期する設定（pluginConfig）に置く |
| [widget-pack](widget-pack/) | **registerWidget** + **registerBookFilter** + **schedulePendingSave** + **readPluginFile / writePluginFile** | ホームのウィジェット（ピン留めメモ・年間読書目標・まだ読んでいない本・本棚に入っていない本・メモを書いた本）。読み終えたかは `getReadState` で決める。ピン留めメモは本文を端末と保存先の両方に置き、端末をまたいで同じ本文にする |
| [smart-shelves](smart-shelves/) | **registerSmartShelf** | 自動の本棚「お気に入り」（★5 を付けた本が自動で入る）。並びは★を付けた日の新しい順で、その日が無い本は取得日の新しい順で後ろ |
| [article-colors](article-colors/) | **registerArticleColor** | 記事の配色に12色（金・水色・ライム・ローズ × 黒地・白地・薄い色の地）を足す。色の値と名前はアプリの本体が持つので、切っても今ある記事の色は変わらない |

> `author-grouping` / `dark-theme` / `highlights-builtin` / `series-grouping` / `memo-templates` / `widget-pack` / `smart-shelves` / `article-colors` の8個は
> 公式のプラグイン（アプリの画面では「公式」の群）として同期フォルダ初期化時に自動配置され、消しても次回起動で復元される（無効化は可能）。
> 単体の `reading-goal` は退役し、年間読書目標は `widget-pack` の `year-goal` に移った（★を付けた日で今年の読了を数える）。

## 作り方・API・イベント

プラグインの作り方、manifest.json の項目、API、イベント、配り方は [docs/plugin-dev.md](../docs/plugin-dev.md)（プラグイン開発者向けガイド）にまとめています。このフォルダの各 `index.js` は、ガイドの API だけで書いた動く実例です。
