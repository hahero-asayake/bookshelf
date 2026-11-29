# イシュー#784 の結果 (記事のタグの上限・OGP の絵 版2)

## step2: OGP の絵 版2 (js/publish-ogp-image.js の layout)

- 版：LAYOUT_VERSION 1→2。入力キー＝[2, 題, tagFit の shown, 発行者名, サイト名, 4色]（measure の結果は入れない＝端末が違っても同じ鍵）。上限を超えた後ろのタグを変えても鍵は変わらない。
- 題：bold 68px・行送り 90・3行まで。上端は 3行 81／2行 126／1行 171。1行に全角15字（3行で45字、超えた分は「…」）。
- タグ：tagFit（5個・1個10字・合計30字・半角0.5字）で先頭から入る分を、25px を基準に必ず1行に並べる。枠の左右＝round(字×20/24)・間＝round(字×14/24)・高さ＝round(字×46/24)・角＝高さの半分・縦の中心 y=403・線 2px。25px で全角30字・5個＝1020px ≦ textW 1024。
- 保険：実際の幅（measure）が textW を超えたら 1px ずつ下げる（下限 20px）。20px でも入らなければ末尾のタグから落とす。2行にしない・右端 x=1120 を超えない。幅は切り上げるが、実フォントの小数のずれ（全角 25px が 25.00009px）で 1px 増えないよう 0.01 を引いてから切り上げる（chromium で全角30字・5個が 24px に下がったのを直した）。
- plan に tagPx（使った字の大きさ）と tagsDropped（保険で落ちた数）を足した（描画には使わない・検査用）。
- textW（左96・右80）は変えない。paint・render・_isBlank は変えない。
- 端末ごとの切り替えは絵には付けない（端末で絵が変わると同じ記事の og.png と ogHash が端末ごとに入れ替わるため）。
- **戻し方**：step2 の commit を revert し、LAYOUT_VERSION を 3 にする（1 に戻すと、版2 で作った控え・ogHash と鍵がぶつからないが、版1 の古い控えが「同じ鍵」として再び使われる端末が出るので、必ず新しい番号にする）。

### 絵の控え (#785 PublishOgpCache) との合い方

単体（tests/unit/ogp-cache-785.test.js の「絵の版2 と控え (#784)」）で確かめた。控えの側は直していない。
- (a) 控えの鍵は PublishOgpImage.hash(layout(...)) の値（版2 の入力キー）。上限を超えた後ろのタグを変えても描き直さない。
- (b) 版1 の鍵の控えがある端末で ensure すると、1回だけ描き直して控えが差し替わる（2回目は描かない）。
- (c) 公開（generator.build・ogCache あり）で、版1 の ogHash を持つ記事は og.png が控えの PNG（版2）になり、ogHash が新しい値になる（ogUnchanged にならない）。

### 実測（chromium と webkit の実フォント・本物の render）

台本：scripts/verify/shot-784-ogp-v2.mjs（画像と results.json の出力先は引数。今回は _vault-work/784/ogp/）。

| 端末 | 見本 | 字(px) | 出たタグ | 落ちた | タグの右端 | 段 | 題の行 | PNG(KB) | 200KB未満 |
|---|---|---|---|---|---|---|---|---|---|
| chromium | full-10-10-4-3-3 | 25 | 5 | 0 | 1116 | 1 | 1 | 56.0 | はい |
| chromium | full-6x5 | 25 | 5 | 0 | 1116 | 1 | 1 | 68.5 | はい |
| chromium | full-10-5-5-5-5 | 25 | 5 | 0 | 1066 | 1 | 1 | 66.6 | はい |
| chromium | half-60 | 24 | 5 | 0 | 1109 | 1 | 1 | 61.2 | はい |
| chromium | upper-W | 20 | 4 | 1 | 1112 | 1 | 1 | 45.3 | はい |
| chromium | normal-3 | 25 | 3 | 0 | 475 | 1 | 1 | 57.7 | はい |
| chromium | no-tags | 25 | 0 | 0 | - | 0 | 1 | 42.4 | はい |
| chromium | title-3lines | 25 | 2 | 0 | 295 | 1 | 3… | 100.3 | はい |
| webkit | full-10-10-4-3-3 | 25 | 5 | 0 | 1116 | 1 | 1 | 40.3 | はい |
| webkit | full-6x5 | 25 | 5 | 0 | 1055 | 1 | 1 | 53.0 | はい |
| webkit | full-10-5-5-5-5 | 25 | 5 | 0 | 1012 | 1 | 1 | 51.6 | はい |
| webkit | half-60 | 24 | 5 | 0 | 1116 | 1 | 1 | 47.6 | はい |
| webkit | upper-W | 20 | 3 | 2 | 891 | 1 | 1 | 28.6 | はい |
| webkit | normal-3 | 25 | 3 | 0 | 457 | 1 | 1 | 43.0 | はい |
| webkit | no-tags | 25 | 0 | 0 | - | 0 | 1 | 28.9 | はい |
| webkit | title-3lines | 25 | 2 | 0 | 295 | 1 | 3… | 92.3 | はい |

- 全角30字・5個（3通り）はどちらの端末も 25px で5個とも1行・右端 ≦ 1116。
- 半角60字（12半角×5）は両端末とも 24px で5個とも1行（計画の見込み 23px より1px大きい＝実フォントの半角は 0.56em より狭い）。
- 大文字 W ばかり（12×5）は 20px まで下がり、chromium で1個・webkit で2個が末尾から落ちた（計画の見込みどおり）。
- PNG はどれも 200KB 未満（最大 100.3KB＝題3行）。

## step4: 公開パネルのタグ欄（案1）と、一覧でまとめて付ける

- 公開パネルのタグ欄は、切り替え artTagRow が新しい形の時、題の下と同じ「タグ」の行（#art-pub-tag-row）に置き換わる。押すと公開パネルを閉じてタグを選ぶ画面を開き（Surface.switchTo）、［完了］・Esc で公開パネルへ戻る（Surface.switchTo）。戻るは「公開パネルを開く前の場所」＝書く画面。
- 切り替えを撤去する時に消す物（'0' の形のためだけに残している）：
  - index.html の #art-pub-tagbar（#art-tags・#art-tag-input・#art-tag-sugg）
  - js/screens/article-editor.js の _artRenderTags の中の #art-tags の描画・_artRenderTagSuggest・_artHideTagSuggest・_artAddTag・_artOnTagInputKeydown と、それを繋ぐ #art-tag-input の on(...)
  - tests/e2e/art-publish-sheet.spec.js の「タグの欄でキーボードが出ると…」（artTagRow='0' で見ている。公開パネルに文字の欄が無くなるので、撤去の時は場面ごと消す）
- 一覧でまとめて付ける：帯の #art-bulk-tag → #art-tag-sheet を bulk の形（this._artTagSheet.bulk・pick）で開く → ［n本に付ける］(#art-tag-bulk-apply) → _artBulkTagApply。
  - 判定：PublishOgpImage.tagBulkPlan（純関数・tests/unit/article-tag-bulk-784.test.js）。
  - 書き込み：PublishArticleStore.updateTagsMany（1回の _persist・失敗したらタグと updatedAt を戻して投げ直す）。
  - 入りきらない記事があれば confirmDialog（cancelLabel:null＝ボタン1つ）で件数と題（先頭3件＋ほかn件）を出す。
- 直した共通の所：js/nav-state.js の closers の控え。switchFace3（Surface.switchTo）は開く面の id が toId なのに input.id で控えていた＝切り替えて開いた面を「戻る」で閉じる手が見つからなかった（今までの使い手 settings-modal も同じ穴）。toId で控えるように直した。
