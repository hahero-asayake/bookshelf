// PublishArticleGenerator - 記事モデルから自己完結の静的 HTML を生成 (S2, ADR-058 / 09_公開システム設計 §11)
//
// 役割:
//   1. 記事のブロック列 (文章/本/本棚) を蔵書データへ解決する
//   2. セマンティック HTML は 1 種類だけを出力し、見た目はテーマ (レイアウト×配色) の CSS だけで切り替える
//      (CSS Zen Garden 型・§11.3)。各要素は安定したクラス名 (.bk-cover .bk-title .bk-author .bk-memo 等) を
//      持ち、繰り返し要素 (.shelf 内の .bk) は grid-template-areas で名前付き配置する (自動配置に依存しない)
//   3. 文章ブロック・長文メモは Markdown → HTML (js/vendor/marked.umd.js。CDN 不使用・vendor 同梱, §11.4)
//   4. 長文メモ埋め込み時は見出しレベルを差分シフトする (固定 +1 にしない・h6 打ち止め・§11.5)
//   5. プライバシーガード: 出力に個人情報 (obsidian vault 名等) が混入していないか検査 (_detectLeak)
//   6. プラグインの公開スナップショット (純データ) をサイト単位の加算スロットとしてフッターへ反映
//      (ADR-042。opts.publishData = [{id, footerNote}]。コード非実行・footerNote のみ受付・必ず esc)
//
// ※ 旧 PublishGenerator (js/publish-generator.js, ページ=1スタイルモデル) とは別モデル・別ファイル。
//    esc/FAVICON/_fmtDate/_year/stripFrontmatter/_amazonUrl/_detectLeak/プラグイン公開スナップショットは
//    旧クラスへ依存せず本ファイルに複製し自己完結させている (公開v2 S3・旧経路撤去に備えた依存切り離し)。
//
// 依存: app.storage.loadAll() / app.storage.readBookMemo(asin,title) / js/vendor/marked.umd.js (grobalThis.marked)

// 記事の見出し階層 (§11.5): 記事 h1 はタイトルのみ。文章ブロックの見出しは h2 から、
// 本のタイトルは h3、そこに埋め込む長文メモは h4 から始める (メモ内の相対関係は保ったまま差分シフト)。
// 「この記事を書いた人」の箱の件数の印 (イシュー#862)。記事を組み終えてから、その回に作れた記事の数に置き換える
const AUTHOR_BOX_COUNT_MARK = '<!--pp-author-count-->';
const ARTICLE_HEADING_LEVEL = { textBlock: 2, bookTitle: 3, detailMemo: 4 };

// イシュー#160: メインスレッドが同期占有されている間は、DOM を書き換えてもブラウザは paint できない
// (マイクロタスクの隙間だけでは足りず、マクロタスク境界へ戻る必要がある)。ブロック解決/変換の各境界で
// これへ await することで、重い記事でも進捗表示が実際に画面へ反映される機会を保証する。
// イシュー#161: #160導入直後の実機報告で「setTimeout(0)を含むタイマー系が一切発火しない」状態
// (Chromeのバックグラウンドタブ/省電力モードによるタイマースロットリング・凍結) が有力候補と特定した
// (人工再現で実機の全観測を再現済み)。setTimeout は上記条件でスロットリング対象になるが、
// MessageChannel の postMessage はスロットリングされない(ブラウザの既知の性質)ため、Promise.race で
// 二重化する＝タイマーが止まっていても MessageChannel 側で復帰できる(治る)。かつ、どちらで復帰したかを
// 呼び出し元へ返す＝次に実機で止まった場合、trace の resumedBy から「タイマーが生きていたか」が
// 実機報告だけで確定できる(直る保証はできない環境要因なので、原因特定を優先)。
// 実測(Node.js/vitest): MessageChannel の postMessage は setTimeout(0) より速く解決するため、
// 常に resumedBy='messageChannel' になる。
// イシュー#163で実ブラウザ(Chromium)実測したところ結果が逆転した: 健全時は3/3・18/20・20/20回と
// 一貫して resumedBy='timeout' が優勢(MessageChannelでなくsetTimeoutが先に解決する)、タイマー完全
// 凍結を人工再現した場合のみ resumedBy='messageChannel' が全件になった。Node.js限定の観測を
// 「通常時は～になる」と一般化していたのがそもそもの誤りで、実ブラウザでは意味が逆になる。
// つまり resumedBy の値そのもの(どちらが多いか)は環境依存で当てにならず、「タイマー健全」と
// 「タイマー凍結だが MessageChannel に救われた」を単独では判別できない(この逆転自体が#163の
// 前提=判別不能性を補強する直接証拠)。判別は下記の timer-lag/timer-lag-summary(lagMs/pending)に
// 委ねる設計にした。(逆に、resumedBy自体が記録されない=yield-doneに到達しない場合はタイマー飢餓、
// という既存の判別経路はこの逆転と無関係に成立する)。
// ポートを明示的に close しないと、Node.js(vitest等)でイベントループを保持し続けプロセスが
// 終了しなくなることを実測で確認したため、決着後に必ず閉じる。
// イシュー#163: resumedBy 単独では「タイマー健全(通常時)」と「タイマー凍結だが MessageChannel に
// 救われた」を区別できない(上記のとおり通常時も常に'messageChannel')。race に負けた setTimeout を
// 捨てずに実際の発火遅延(lagMs)を onTimerLag へ通知する＝settled 後(既に MessageChannel で決着済み)
// でも通知は必ず行う(settled ガードは finish() の二重解決防止のみに使い、通知はその外で行う)。
// lagMs には次ブロックの同期処理時間(Markdown変換等)が乗る＝健全時でも数ms〜数百msになりうるが、
// タイマーがスロットリング/凍結されている場合は数十秒〜分に跳ねる、または(バックグラウンドタブ丸ごと
// 凍結等で)build 完了時点になっても発火しない(pending)という桁違いの差で読み取る設計 (呼び出し元
// _renderBlocks 側で集計)。setTimeout 自体は元から clearTimeout していない(ワンショット0ms)ため、
// この観測のために新たなタイマー/ハンドルは追加しない。
const _yieldToEventLoop = (onTimerLag) => new Promise((resolve) => {
    const startedAt = Date.now();
    let settled = false;
    let ch = null;
    const finish = (via) => {
        if (settled) return;
        settled = true;
        if (ch) { ch.port1.close(); ch.port2.close(); }
        resolve(via);
    };
    setTimeout(() => {
        finish('timeout');
        if (typeof onTimerLag === 'function') onTimerLag(Date.now() - startedAt);
    }, 0);
    if (typeof MessageChannel !== 'undefined') {
        ch = new MessageChannel();
        ch.port1.onmessage = () => finish('messageChannel');
        ch.port2.postMessage(0);
    }
});

// イシュー#163: 個別の遅延超過(trace肥大抑制のための閾値)。build 1回分の集計は _renderBlocks 側。
const ART_TIMER_LAG_EVENT_MS = 250;
let _timerLagBuildSeq = 0; // _renderBlocks 呼び出し(記事1件のレンダリング)ごとに一意＝集計混入防止

// 配色トークン12案 (イシュー#257・9/28 ハヘロ決裁。金/水色/ライム/ローズ × ダーク/白地/補色地)。
// 値の正本 (hexは転記のみ・独自調整なし):
//   ダーク4案   = _local/mock-templates-v8-palettes12-20260928/palettes12.mjs の 01/04/07/10
//   白地4案     = _local/mock-templates-v9-white-20260928/whites5.mjs の W2版 (02-W2/05-W2/08-W2/11-W2)
//   補色地4案   = _local/mock-templates-v10-comp-deep-20260928/comp_deep.mjs の「中」(03/06/09/12)
// キー名は「色相-モード」(系統×モード順に定義)。旧10色 (red〜white) からの読み替えは
// publish-article-store.js の normalizeTheme() 側で吸収する (移行コードは書かない, ADR-006)。
// 全12案とも本文/地・見出し/地・リンク/地・短文メモ文字/箱・補助文字/地の5組がAA(4.5以上)確認済み
// (各正本ディレクトリの 00_index.md・contrast.json)。
// cov (書影プレースホルダ面。旧cov1/cov2のグラデーションを廃止し単色化, イシュー#257「グラデーションは
// 使わない」) は surface の値を使う (line流用は差し戻し・2026-09-29②指摘: プレースホルダーの文字(sub)は
// lineの上だとAA未達(実測1.94〜3.80)だった。sub-on-surfaceは12案全数4.52〜4.56でAA適合・モックの
// 「短文メモ文字/箱」組と同一組み合わせのため新規探索不要、値は正本surfaceをそのまま転記)。
// elev (面の分け方) はダーク4案=none (影が見えないので境界線で分ける、既存踏襲)。白地・補色地8案は
// txt色をRGBに変換した薄い影 (`0 2px 10px rgba(R,G,B,.07)`、既存10色と同じ作り)。
// この表は「描ける色」の表で、「選べる色」(publish-article-store.js の ARTICLE_COLORS) とは別 (イシュー#1040)。
// 12色を選ぶ口は公式のプラグイン「記事の配色」が足すが、値はここに残す＝プラグインが読まれない時も今ある記事の色が変わらない。
// 鍵を消したり値を変えたりすると、今ある記事の色が変わる (tests/unit/article-colors-1040.test.js が落とす)。
const ARTICLE_COLOR_TOKENS = {
    // ---------- Reads と同じ顔 (イシュー#1022・ハヘロ決裁2026-12-28「２ウ」＝新しい記事の既定) ----------
    // 値は Reads の頭の色 (地・字・補助・線・面・差し色＝深緑) と同じ。
    'reads-white': { bg: '#ffffff', surface: '#f6f5f1', txt: '#1c1c1a', sub: '#5c5c57', line: '#e4e2dc', acc: '#0b5c47', accT: '#ffffff', cov: '#f6f5f1', elev: '0 2px 10px rgba(28,28,26,.07)' },
    // ---------- A系統：金 (v8 no.01/02-W2/03) ----------
    'gold-dark': { bg: '#1c1a17', surface: '#26231f', txt: '#efe9df', sub: '#b7ab97', line: '#847761', acc: '#c99a3a', accT: '#1c1a17', cov: '#26231f', elev: 'none' },
    'gold-white': { bg: '#fafafa', surface: '#f2f0ea', txt: '#2e2a24', sub: '#786c54', line: '#ded5c1', acc: '#906e28', accT: '#ffffff', cov: '#f2f0ea', elev: '0 2px 10px rgba(46,42,36,.07)' },
    'gold-comp': { bg: '#d8dfee', surface: '#c0cde8', txt: '#25272d', sub: '#4c576e', line: '#94acdb', acc: '#7b5e22', accT: '#ffffff', cov: '#c0cde8', elev: '0 2px 10px rgba(37,39,45,.07)' },
    // ---------- B系統：水色/藍 (v8 no.04/05-W2/06) ----------
    'aqua-dark': { bg: '#12182a', surface: '#1b2338', txt: '#e8ecf5', sub: '#a9b3c9', line: '#6375a8', acc: '#6fb2e6', accT: '#0c1220', cov: '#1b2338', elev: 'none' },
    'aqua-white': { bg: '#fafafa', surface: '#eaeff2', txt: '#24292e', sub: '#596f80', line: '#c1d2de', acc: '#2177bb', accT: '#ffffff', cov: '#eaeff2', elev: '0 2px 10px rgba(36,41,46,.07)' },
    'aqua-comp': { bg: '#eee1d8', surface: '#e8d1c0', txt: '#2d2825', sub: '#6b594b', line: '#dbb394', acc: '#1c69a5', accT: '#ffffff', cov: '#e8d1c0', elev: '0 2px 10px rgba(45,40,37,.07)' },
    // ---------- C系統：ライム/苔色 (v8 no.07/08-W2/09) ----------
    'lime-dark': { bg: '#101a13', surface: '#18251b', txt: '#e6efe4', sub: '#a7bba3', line: '#5e7c64', acc: '#8fd15a', accT: '#132015', cov: '#18251b', elev: 'none' },
    'lime-white': { bg: '#fafafa', surface: '#edf2ea', txt: '#282e24', sub: '#607351', line: '#cedec1', acc: '#4d8024', accT: '#ffffff', cov: '#edf2ea', elev: '0 2px 10px rgba(40,46,36,.07)' },
    'lime-comp': { bg: '#e4d8ee', surface: '#d6c0e8', txt: '#29252d', sub: '#5f4d6e', line: '#bb94db', acc: '#416c1e', accT: '#ffffff', cov: '#d6c0e8', elev: '0 2px 10px rgba(41,37,45,.07)' },
    // ---------- D系統：ローズ/蘇芳 (v8 no.10/11-W2/12) ----------
    'rose-dark': { bg: '#1a1420', surface: '#241b2c', txt: '#ece3f2', sub: '#b8a9c4', line: '#7f6a89', acc: '#e37fa0', accT: '#1a1420', cov: '#241b2c', elev: 'none' },
    'rose-white': { bg: '#fafafa', surface: '#f2eaed', txt: '#2e2427', sub: '#895f6d', line: '#dec1ca', acc: '#d23368', accT: '#ffffff', cov: '#f2eaed', elev: '0 2px 10px rgba(46,36,39,.07)' },
    'rose-comp': { bg: '#d8eee7', surface: '#c0e8da', txt: '#252d2a', sub: '#49695e', line: '#94dbc3', acc: '#c32a5d', accT: '#ffffff', cov: '#c0e8da', elev: '0 2px 10px rgba(37,45,42,.07)' }
};

// ===== 構造 CSS (全レイアウト共通・コアが出す HTML はこれ1種類。色は var() 参照のみ・レイアウトは色を知らない) =====
// イシュー#251: 3テンプレ(本A×棚A・本C×棚C・本C×棚D)への統合に合わせ、モック正本
// (bookshelf/_local/mock-templates-v5-20260928/build_v5.mjs)の確定値を反映する。
//   - .article の幅を760px→600px(全角35〜40字の1カラム、TEXT_CSS)に変更。
//   イシュー#278 (ハヘロ決裁2026-10-12「3,860」): .article を600px→860pxへ。エディタのキャンバスはこの出力を
//   そのまま描くため、閲覧状態と公開ページの1px一致 (#268) は保たれる。狭い画面は max-width なので従来どおり縮む。
//   - 見出しh2/h3・本文p/ul/ol・引用の文字サイズ/行間をTEXT_CSSの値に統一(h4-h6は既存のcolor:accのみ据え置き)。
//   - 表・引用線・リスト記号(GLOBAL_PROSE_CSS)を.blk-text/.bk-detail共通に追加。表はv3の見た目(枠線1px・
//     thのみ背景・padding 7px 10px・文字14px)に統一(以前はテーブル用のCSSが無く素のまま出ていた)。
//   - 短文メモ(.bk-memo)の見た目(淡い角丸の箱)を全ブロック共通にする(MEMO_CSS)。旧レイアウト(wall/count/card)
//     ではレイアウトごとに.bk-memoの背景を個別定義していたが、新3テンプレは3つとも同じ見た目のため
//     レイアウト非依存のBASE側に統一する。
//   - 書影を<a class="bk-cover-link">で包む(#233の知見)。.bk-coverの幅は100%にしaspect-ratioはそのまま維持。
// イシュー#1005 (ハヘロ決裁 2026-12-20「２ウ、1,2,3」): 記事の字を読む場の /top に揃える。
//   本文の書体と行間 (16px/1.7) は /top の body、題と見出し h2・h3 は /top の札の題 (--hub-serif) と同じ明朝。
//   値は読む場と別に配るため写しで持つ＝読む場の側の検査が、/top の値と字のまま突き合わせる
//   (片方だけ変えたら赤)。色はテーマの変数のまま。
//   幅640以下では題を26px (/top の帯の題と同じ) に縮める・足は字12px で本文と同じ幅 (860px)。
const ARTICLE_FONT_SANS = 'system-ui, -apple-system, "Hiragino Sans", "Noto Sans JP", sans-serif';
const ARTICLE_FONT_SERIF = '"Noto Serif JP", "Noto Serif CJK JP", "Hiragino Mincho ProN", "Yu Mincho", serif';
const ARTICLE_LINE_HEIGHT = '1.7';
const ARTICLE_BASE_CSS = `
*{box-sizing:border-box;margin:0;padding:0}
body{font-family:${ARTICLE_FONT_SANS};font-size:16px;line-height:${ARTICLE_LINE_HEIGHT};background:var(--bg);color:var(--txt)}
img{max-width:100%;display:block}
a{color:var(--acc)}
.article{max-width:860px;margin:0 auto;padding:48px 24px 60px}
.blk{margin:0 0 36px}
.article>h1{font-family:${ARTICLE_FONT_SERIF};font-size:34px;line-height:1.28;margin:0 0 12px}
@media(max-width:640px){.article>h1{font-size:26px;line-height:1.4}}
.tags{display:flex;flex-wrap:wrap;gap:8px;margin:16px 0 36px;list-style:none}
.tags .tag{font-size:11px;padding:3px 11px;border-radius:999px;color:var(--sub);background:var(--surface);border:1px solid var(--line)}
.blk-text h2,.blk-text h3,.blk-text h4,.blk-text h5,.blk-text h6{color:var(--acc);margin:1.2em 0 .5em}
.blk-text h2,.blk-text h3{font-family:${ARTICLE_FONT_SERIF}}
.blk-text h2{font-size:22px;line-height:1.4;margin:1.3em 0 .6em}
.blk-text h3{font-size:18px;line-height:1.4;margin:1.1em 0 .5em}
.blk-text>:first-child{margin-top:0}
.blk-text p,.blk-text ul,.blk-text ol{font-size:16px;line-height:${ARTICLE_LINE_HEIGHT};margin:0 0 16px}
.blk-text blockquote{font-size:15px;line-height:1.8}
.blk-text blockquote,.bk-detail blockquote{margin:0 0 1em;padding:.15em 1em;border-left:3px solid var(--line);color:var(--sub)}
.blk-text ul,.blk-text ol,.bk-detail ul,.bk-detail ol{padding-left:1.4em}
.blk-text ul,.bk-detail ul{list-style:disc outside}
.blk-text ol,.bk-detail ol{list-style:decimal outside}
.blk-text li,.bk-detail li{margin:0 0 .25em}
.blk-text table,.bk-detail table{width:100%;border-collapse:collapse;font-size:14px;margin:0 0 14px}
.blk-text th,.blk-text td,.bk-detail th,.bk-detail td{border:1px solid var(--line);padding:7px 10px;text-align:left}
.blk-text th,.bk-detail th{background:var(--surface);color:var(--txt)}
.blk-text strong,.bk-detail strong{font-weight:700}
.bk-cover-link{display:block}
.bk-cover{aspect-ratio:5/7;object-fit:cover;border-radius:4px;background:var(--cov);border:1px solid var(--line);width:100%}
.bk-cover.cover-ph{display:flex;align-items:center;justify-content:center;text-align:center;padding:10px;font-size:11px;font-weight:600;line-height:1.35;color:var(--sub);overflow:hidden}
.bk-title{font-size:13px;margin:8px 0 2px;font-weight:700}
.bk-title a{color:inherit;text-decoration:none}
.bk-author{font-size:11px;color:var(--sub)}
.bk-rating{font-size:13px;margin-top:4px;letter-spacing:.05em}
.bk-star-filled{color:var(--acc)}
.bk-star-empty{color:var(--sub)}
.bk-memo{font-size:12.5px;margin-top:6px;color:var(--sub);line-height:1.6;white-space:pre-wrap;background:var(--surface);border-radius:7px;padding:7px 9px}
.bk-detail{font-size:12px;margin-top:8px;color:var(--sub);line-height:1.7}
.bk-detail h2,.bk-detail h3,.bk-detail h4,.bk-detail h5,.bk-detail h6{color:var(--txt);margin:1em 0 .4em;font-size:1em}
.blk-book{display:grid;grid-template-columns:150px 1fr;gap:24px;align-items:start;padding:22px;
  border-radius:10px;background:var(--surface);border:1px solid var(--line);box-shadow:var(--elev)}
.blk-book .bk-title{font-size:17px;margin:0 0 3px}
.blk-book .bk-author{margin-bottom:12px}
@media(max-width:640px){.blk-book{grid-template-columns:minmax(0,1fr)}.blk-book .bk-cover-link{width:150px;max-width:100%}}
.pub-ad-top{display:flex;align-items:center;gap:.45em;margin:0 0 20px;color:var(--sub);font-size:11px;line-height:1.4}
.pub-ad-tag{font-size:10px;font-weight:600;letter-spacing:.06em;border:1px solid var(--line);border-radius:4px;padding:.05em .45em;flex:none}
footer.pub-footer{max-width:860px;margin:0 auto;padding:18px 24px 30px;font-size:12px;color:var(--sub);line-height:1.8;border-top:1px solid var(--line)}
footer.pub-footer p{margin:.3rem 0}
footer.pub-footer a{color:var(--sub);position:relative}
/* ::after でタップ領域を拡張 (見た目は変えない)。p{margin:.3rem}の行間はmargin collapseで
   実質4.8pxしか無いため、隣接行のリンクと重ならない範囲に制限する(#225 P7残り・イシュー#258・
   ui-standards §2-24)。pub-legalは最終行で下方向に余裕があるため非対称に広げて44px達成、
   pub-poweredは上下とも隣接行がありgap4.8pxしか無いため対称22.8px止まり(44px未達=理由込みでstep3報告)。 */
footer.pub-footer .pub-powered a::after{content:"";position:absolute;left:0;top:-2.4px;width:100%;height:22.8px}
footer.pub-footer .pub-legal a::after{content:"";position:absolute;left:0;top:-2.4px;width:100%;height:44px}
/* 読者→アプリ/ハブの導線 (イシュー#345・A案)。pub-cta a は ::after によるタップ領域拡張を使わず
   padding 自体で44px近いタップ領域を確保する独立ボタンなので、footer.pub-footer a の ::after を打ち消す。 */
footer.pub-footer .pub-cta{margin:.8rem 0 1rem;display:flex;flex-wrap:wrap;gap:10px}
footer.pub-footer .pub-cta a{position:static;display:inline-flex;align-items:center;padding:11px 16px;border-radius:8px;font-size:12px;text-decoration:none;box-sizing:border-box}
footer.pub-footer .pub-cta a::after{content:none}
footer.pub-footer .pub-cta-primary{background:var(--acc);color:var(--acc-t)}
footer.pub-footer .pub-cta-secondary{background:transparent;border:1px solid var(--line);color:var(--sub)}
`;

// ===== レイアウト CSS (3テンプレのみ・色を知らない・var() だけ参照。.bk は grid-template-areas/subgrid で
// 名前付き配置する) =====
// イシュー#251: #249で確定した3テンプレ(本A×棚A・本C×棚C・本C×棚D)に総入れ替え(旧 wall/count/card は
// 廃止・store側で読み替える, C-1案)。値は build_v5.mjs の BOOK_A_CSS/BOOK_C_CSS/SHELF_A_CSS/SHELF_C_CSS/
// SHELF_D_CSS(モック正本, .book-a/.book-c/.shelf-a/.shelf-c/.shelf-d クラスセレクタ) を [data-layout="..."]
// 属性セレクタへ機械的に変換した値。本ブロックCSSと本棚ブロックCSSを同じ data-layout 値の下にまとめる
// (B-1案・エディタのレイアウト選択に3テンプレをそのまま出せる)。
// 注意: 各ルールは必ず ".bk .bk-*" のように本棚グリッドの繰り返し要素 (.shelf > .bk) の子孫だけに
// スコープする。".bk-*" 単体セレクタにすると本ブロック (.blk-book) 内の同名クラスにも
// grid-area/grid-row が漏れて配置が壊れる (旧レイアウトの完了条件検証で発見済みの罠)。
// 書影は <a class="bk-cover-link"> で包む(#233の知見)ため、grid-area/grid-row は <img class="bk-cover">
// ではなく .bk-cover-link 側に付ける。
const ARTICLE_LAYOUT_CSS = {
    // 本A×棚A(「書影を大きく」): 本ブロック=書影を上に大きく中央・濃い背景なし(上下1px線で区切る)。
    // 本棚=表紙カード(棚A)。CSS subgridで行内の最長書名に著者/★/メモを揃える(PC3列・スマホ2列)。
    'book-a-shelf-a': `
[data-layout="book-a-shelf-a"] .blk-book{grid-template-columns:minmax(0,1fr);justify-items:center;padding:28px 24px;
  background:var(--bg);border:0;box-shadow:none;border-radius:0;border-top:1px solid var(--line);border-bottom:1px solid var(--line)}
[data-layout="book-a-shelf-a"] .blk-book .bk-cover-link{width:min(240px,72%)}
[data-layout="book-a-shelf-a"] .blk-book-body{width:100%}
[data-layout="book-a-shelf-a"] .blk-book .bk-title{font-size:20px;text-align:center;margin-top:4px}
[data-layout="book-a-shelf-a"] .blk-book .bk-author,[data-layout="book-a-shelf-a"] .blk-book .bk-rating{text-align:center}
[data-layout="book-a-shelf-a"] .blk-book .bk-memo{text-align:center}
[data-layout="book-a-shelf-a"] .blk-book .bk-detail{font-size:14px}
[data-layout="book-a-shelf-a"] .shelf{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));grid-auto-rows:auto;gap:26px 20px}
[data-layout="book-a-shelf-a"] .bk{display:grid;grid-template-rows:subgrid;grid-row:span 5;row-gap:0;grid-template-columns:minmax(0,1fr);justify-items:center;align-content:start;text-align:center}
[data-layout="book-a-shelf-a"] .bk .bk-cover-link{grid-row:1;width:min(160px,80%)}
[data-layout="book-a-shelf-a"] .bk .bk-title{grid-row:2;font-size:15px;line-height:1.4;margin:8px 0 2px}
[data-layout="book-a-shelf-a"] .bk .bk-author{grid-row:3}
[data-layout="book-a-shelf-a"] .bk .bk-rating{grid-row:4}
[data-layout="book-a-shelf-a"] .bk .bk-memo{grid-row:5}
@media(min-width:641px){[data-layout="book-a-shelf-a"] .shelf{grid-template-columns:repeat(3,minmax(0,1fr))}}
`,
    // 本C×棚C(「文章に書影を添える」): 本ブロック=書影(88px)を左に添えて回り込ませ、短文メモの手前で
    // clear:both(回り込み解消)。本棚=棚C(縦詰め1列・短文メモは書影の下から全幅)。
    'book-c-shelf-c': `
[data-layout="book-c-shelf-c"] .blk-book{display:block;background:none;border:0;padding:0;box-shadow:none;border-radius:0}
[data-layout="book-c-shelf-c"] .blk-book::after{content:"";display:block;clear:both}
[data-layout="book-c-shelf-c"] .blk-book .bk-cover-link{float:left;width:88px;max-width:100%;margin:0 18px 8px 0}
[data-layout="book-c-shelf-c"] .blk-book-body{display:block}
[data-layout="book-c-shelf-c"] .blk-book .bk-title{font-size:19px}
[data-layout="book-c-shelf-c"] .blk-book .bk-memo{clear:both;margin-top:2px}
[data-layout="book-c-shelf-c"] .blk-book .bk-detail{clear:both;font-size:15px;line-height:1.9;color:var(--txt)}
[data-layout="book-c-shelf-c"] .shelf{display:flex;flex-direction:column}
[data-layout="book-c-shelf-c"] .bk{display:grid;grid-template-columns:48px minmax(0,1fr) auto;column-gap:12px;align-content:start;padding:11px 0;border-top:1px solid var(--line);
  grid-template-areas:"cov ttl ttl" "cov auth rating" "memo memo memo"}
[data-layout="book-c-shelf-c"] .bk .bk-cover-link{grid-area:cov;align-self:start}
[data-layout="book-c-shelf-c"] .bk .bk-title{grid-area:ttl;margin:0;font-size:15px}
[data-layout="book-c-shelf-c"] .bk .bk-author{grid-area:auth}
[data-layout="book-c-shelf-c"] .bk .bk-rating{grid-area:rating;margin-top:0;font-size:11px}
[data-layout="book-c-shelf-c"] .bk .bk-memo{grid-area:memo;margin-top:6px}
`,
    // 本C×棚D(「番号つきで並べる」): 本ブロック=本Cと同じ(書影を左に添える)。本棚=棚D(番号つき縦リスト。
    // 短文メモは書影の下から全幅)。
    'book-c-shelf-d': `
[data-layout="book-c-shelf-d"] .blk-book{display:block;background:none;border:0;padding:0;box-shadow:none;border-radius:0}
[data-layout="book-c-shelf-d"] .blk-book::after{content:"";display:block;clear:both}
[data-layout="book-c-shelf-d"] .blk-book .bk-cover-link{float:left;width:88px;max-width:100%;margin:0 18px 8px 0}
[data-layout="book-c-shelf-d"] .blk-book-body{display:block}
[data-layout="book-c-shelf-d"] .blk-book .bk-title{font-size:19px}
[data-layout="book-c-shelf-d"] .blk-book .bk-memo{clear:both;margin-top:2px}
[data-layout="book-c-shelf-d"] .blk-book .bk-detail{clear:both;font-size:15px;line-height:1.9;color:var(--txt)}
[data-layout="book-c-shelf-d"] .shelf{display:flex;flex-direction:column;counter-reset:n}
[data-layout="book-c-shelf-d"] .bk{display:grid;grid-template-columns:66px 66px 1fr;gap:2px 16px;align-content:start;padding:20px 0;border-top:1px solid var(--line);
  grid-template-areas:"num cov ttl" "num cov auth" "num cov rating" "memo memo memo"}
[data-layout="book-c-shelf-d"] .bk::before{grid-area:num;counter-increment:n;content:counter(n,decimal-leading-zero);font-size:40px;line-height:.95;font-weight:800;color:var(--acc)}
[data-layout="book-c-shelf-d"] .bk .bk-cover-link{grid-area:cov;align-self:start}
[data-layout="book-c-shelf-d"] .bk .bk-title{grid-area:ttl;font-size:17px;margin:0 0 2px}
[data-layout="book-c-shelf-d"] .bk .bk-author{grid-area:auth}
[data-layout="book-c-shelf-d"] .bk .bk-rating{grid-area:rating}
[data-layout="book-c-shelf-d"] .bk .bk-memo{grid-area:memo;margin-top:8px}
@media(max-width:560px){[data-layout="book-c-shelf-d"] .bk{grid-template-columns:52px 52px 1fr}}
`
};

class PublishArticleGenerator {
    constructor(app) {
        this.app = app;
    }

    // イシュー#156: 長文メモ読込 (readBookMemo) がどの経路 (fetch が実際に走るか否か) を通るかを
    // onProgress 経由で画面/ログへ出すためのラベル。app.storage.adapter が無い (unit テストの簡易
    // モック等) 場合は '不明' を返す (計装のみ・存在しなくても readBookMemo 自体は動く)。
    _adapterKindLabel() {
        const ctor = this.app && this.app.storage && this.app.storage.adapter && this.app.storage.adapter.constructor;
        const name = ctor && ctor.name;
        if (name === 'GitHubAdapter') return 'GitHub（fetch経由）';
        if (name === 'HubStorageAdapter') return 'Asayake アカウント（fetch経由）';
        if (name === 'LocalFSAdapter') return 'この端末のフォルダ（fetchなし）';
        return name || '不明';
    }

    // ===== 旧 PublishGenerator から複製した純粋ユーティリティ (依存切り離し・公開v2 S3) =====
    // 旧モデル撤去後も本ファイル単体で完結させるため、日付整形/favicon を自前で持つ。
    // esc は実装を持たない委譲 (イシュー#523 U6・js/ui/escape.js BookshelfEscape.escapeHtml が実体)。
    // 既存テスト (publish-article-generator.test.js) が PublishArticleGenerator.esc を直接呼ぶため、
    // 呼び出し名自体は残す。
    static esc(s) {
        return BookshelfEscape.escapeHtml(s);
    }

    static get FAVICON() {
        return "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 32 32'%3E%3ClinearGradient id='s' gradientUnits='userSpaceOnUse' x1='0' y1='17.4' x2='0' y2='27'%3E%3Cstop stop-color='%23ef8439'/%3E%3Cstop offset='1' stop-color='%23e0602c'/%3E%3C/linearGradient%3E%3Cpath fill='%23f6f5f1' d='M0 26.5V6A6 6 0 0 1 6 0H26A6 6 0 0 1 32 6V26.5Z'/%3E%3Cpath fill='url(%23s)' d='M11.4 27A9.6 9.6 0 0 1 30.6 27Z'/%3E%3Cpath fill='%230b5c47' d='M0 25C10 24.5 20 24.9 32 26A6 6 0 0 1 26 32H6A6 6 0 0 1 0 26Z'/%3E%3Cpath fill='%230b5c47' d='M4 5.96L6.98 6.22C7.01 9 7.01 11.79 7.01 14.64L7.01 16.06C7.01 18.88 7.01 21.7 6.98 24.46L4 24.71L4 25.6L13.64 25.6L13.64 24.71L10.63 24.46C10.57 21.7 10.57 18.91 10.57 15.95L12.52 15.95C15.09 15.95 15.84 16.9 16.44 19.21L17.71 23.62C18.01 25.29 19.12 25.93 21.41 25.93C22.68 25.93 23.49 25.8 24.36 25.6L24.36 24.71L21.53 24.54L20.15 19.58C19.54 17.18 18.61 15.92 15.63 15.5C19.84 14.89 21.65 12.77 21.65 10.34C21.65 7 18.85 5.1 13.85 5.1L4 5.1ZM10.63 6.08L13.13 6.08C16.56 6.08 18.22 7.67 18.22 10.37C18.22 12.97 16.53 15.03 13.16 15.03L10.57 15.03C10.57 11.68 10.57 8.84 10.63 6.08Z'/%3E%3Ccircle cx='14.28' cy='10.7' r='1.9' fill='%230b5c47'/%3E%3C/svg%3E";
    }

    static _fmtDate(ms) {
        if (!ms) return '';
        const d = new Date(ms);
        if (isNaN(d.getTime())) return '';
        const p = (n) => String(n).padStart(2, '0');
        return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
    }

    static _year(ms) {
        const d = ms ? new Date(ms) : new Date();
        return isNaN(d.getTime()) ? new Date().getFullYear() : d.getFullYear();
    }

    static stripFrontmatter(text) {
        return String(text || '').replace(/^---\r?\n[\s\S]*?\r?\n---(\r?\n|$)/, '').trim();
    }

    // marked v18.0.9 の emStrong トークナイザーは、開始デリミタ (*/_) にマッチするたびに
    // 対応する終了デリミタを残り文字列全体から探索する実装で、対応する終了デリミタが
    // 存在しない (閉じない強調記号が連続する) 入力では O(n^2) に劣化する (イシュー#153 実測:
    // 1MB の閉じない強調記号列で 11 秒、メインスレッドを同期占有し「生成中…」が固まって見える
    // 直接原因と確認)。emStrong はテキスト中の全位置で呼ばれる (マッチしなければ即 return する
    // だけ) ため、単純な呼び出し回数では *_ を含まない通常の文章でも上限に達してしまう
    // (実測で発覚)。開始デリミタ候補にマッチした回数 (＝重い探索ループに入った回数) だけを
    // 数え、それが上限を超えたら以降はデリミタ1文字をプレーンテキストとして消費するだけの
    // 軽量フォールバックに切り替える。
    static _EM_STRONG_LDELIM_LIMIT = 800;

    // opts.onHeavyEmStrongCall (イシュー#520・省略可): 重い探索(originalEmStrong=対応する終了
    // デリミタを残り文字列全体から探す処理)へ実際にdispatchした回数を外部から数えるための観測口。
    // onDegradedと同型(省略時は呼ばれない=既定の動きは1バイトも変わらない)。安全弁が効いていれば
    // この回数は入力サイズに関わらずほぼ一定(実測: 128K〜1MBいずれも1400回程度)になる。安全弁が
    // 外れる(劣化する)とサイズにほぼ比例して増え続ける(実測: 128Kで4885〜1MBで39046)。回帰テスト
    // (tests/unit/publish-article-generator.test.js)が、時間を使わずこの回数で判定するために使う。
    static _makeGuardedTokenizer(g, opts = {}) {
        const tokenizer = new g.Tokenizer();
        const originalEmStrong = tokenizer.emStrong.bind(tokenizer);
        let ldelimMatches = 0;
        let degraded = false;
        tokenizer.emStrong = function (src, maskedSrc, prevChar) {
            if (!degraded) {
                tokenizer.rules.inline.emStrongLDelim.lastIndex = 0;
                if (tokenizer.rules.inline.emStrongLDelim.test(src)) ldelimMatches++;
                if (ldelimMatches > PublishArticleGenerator._EM_STRONG_LDELIM_LIMIT) degraded = true;
            }
            if (degraded) {
                const m = /^([*_])\1*/.exec(src);
                return m ? { type: 'text', raw: m[0], text: m[0] } : undefined;
            }
            if (typeof opts.onHeavyEmStrongCall === 'function') opts.onHeavyEmStrongCall();
            return originalEmStrong(src, maskedSrc, prevChar);
        };
        return { tokenizer, wasDegraded: () => degraded };
    }

    // ===== Markdown → HTML (js/vendor/marked.umd.js, CDN不使用・§11.4) =====
    //
    // 生 HTML の混入 (<script> 等) は renderer.html でエスケープし、リンク/画像は http(s):/mailto: の
    // スキームのみ許可する (それ以外は無効化)。CSP script-src 'none' に加えた多層防御。
    // opts.breaks (既定 false): true で単独の改行を <br> にする (アプリの中で読む表示＝プラグイン API の
    // renderMarkdown・イシュー#978。公開の記事は false のまま＝出力を変えない)。
    static markdownToHtml(markdown, opts = {}) {
        const src = String(markdown == null ? '' : markdown);
        if (!src.trim()) return '';
        const esc = PublishArticleGenerator.esc;
        const g = (typeof globalThis !== 'undefined' && globalThis.marked) ||
                  (typeof window !== 'undefined' && window.marked);
        if (!g || typeof g.parse !== 'function' || typeof g.Renderer !== 'function') {
            // vendor 未ロード時のフォールバック (テスト環境の取りこぼし対策)。素の段落として escape する。
            return `<p>${esc(src)}</p>`;
        }
        const SAFE_URL_RE = /^(https?:|mailto:)/i;
        const safeHref = (href) => { const h = String(href || '').trim(); return SAFE_URL_RE.test(h) ? h : null; };
        const renderer = new g.Renderer();
        renderer.html = (token) => esc(typeof token === 'string' ? token : (token && (token.text ?? token.raw)) || '');
        // リンクテキストは (安全のため) プレーンテキスト化する。ネストした強調等の装飾は失われるが、
        // 生 HTML/危険スキームの混入を確実に防げる方を優先する (§11.4・リッチ機能は作り込まない方針)。
        renderer.link = (token) => {
            const href = safeHref(token.href);
            const text = esc(token.text != null ? token.text : '');
            if (!href) return text;
            const title = token.title ? ` title="${esc(token.title)}"` : '';
            return `<a href="${esc(href)}"${title} rel="nofollow noopener" target="_blank">${text}</a>`;
        };
        renderer.image = (token) => {
            const href = safeHref(token.href);
            if (!href) return '';
            return `<img src="${esc(href)}" alt="${esc(token.text || '')}" loading="lazy">`;
        };
        const { tokenizer, wasDegraded } = PublishArticleGenerator._makeGuardedTokenizer(g, opts);
        const html = g.parse(src, { renderer, tokenizer, gfm: true, breaks: opts.breaks === true });
        if (wasDegraded()) {
            console.warn(`[markdownToHtml] 強調記号の解析が上限(${PublishArticleGenerator._EM_STRONG_LDELIM_LIMIT}回)を超えたため一部を装飾なしで表示しました (${src.length}文字, イシュー#153)`);
            if (typeof opts.onDegraded === 'function') opts.onDegraded();
        }
        return html;
    }

    // ===== 見出しシフト (§11.5) =====
    //
    // html 内で最も浅い見出しレベルを検出し、targetLevel との差分だけ一律シフトする (固定 +1 にしない)。
    // 相対関係は保つ・h6 で打ち止め。見出しが無ければそのまま返す。純関数 (テストしやすい形で切り出し)。
    static shiftHtmlHeadings(html, targetLevel) {
        const src = String(html == null ? '' : html);
        const levels = [];
        const scan = /<h([1-6])(?=[\s>])/gi;
        let m;
        while ((m = scan.exec(src))) levels.push(Number(m[1]));
        if (!levels.length) return src;
        const minLevel = Math.min(...levels);
        const delta = targetLevel - minLevel;
        if (!delta) return src;
        return src.replace(/<(\/)?h([1-6])(?=[\s>])/gi, (whole, closing, lvl) => {
            const nl = Math.max(1, Math.min(6, Number(lvl) + delta));
            return `<${closing || ''}h${nl}`;
        });
    }

    // ===== 配色 / レイアウト CSS =====
    static colorTokensCss(color) {
        // 知らない鍵は前からの既定 (aqua-white) へ落とす＝今ある記事の色を変えない (イシュー#1022・新しい記事の既定とは別)
        const fallbackKey = (typeof globalThis !== 'undefined' && globalThis.ARTICLE_FALLBACK_COLOR) || 'aqua-white';
        const t = ARTICLE_COLOR_TOKENS[color] || ARTICLE_COLOR_TOKENS[fallbackKey];
        return `:root{--bg:${t.bg};--surface:${t.surface};--txt:${t.txt};--sub:${t.sub};--line:${t.line};` +
            `--acc:${t.acc};--acc-t:${t.accT};--cov:${t.cov};--elev:${t.elev}}`;
    }
    static layoutCss(layout) {
        return ARTICLE_LAYOUT_CSS[layout] || ARTICLE_LAYOUT_CSS['book-a-shelf-a'];
    }

    // ===== Amazon リンク (旧 PublishGenerator._amazonUrl と同ロジック。ADR-033/034追補) =====
    _amazonUrl(asin, linkOpts) {
        const a = encodeURIComponent(asin);
        if (linkOpts && linkOpts.goBase) return `${linkOpts.goBase}/${a}`;
        let url = `https://www.amazon.co.jp/dp/${a}`;
        const tag = linkOpts && linkOpts.tag;
        if (tag) url += `?tag=${encodeURIComponent(tag)}`;
        return url;
    }

    _helpers() {
        const esc = PublishArticleGenerator.esc;
        // Amazonリンクは書影と書名をクリック (ボタン無し、イシュー#251)。書影を <a> で包むときは
        // grid-area/grid-row を <a class="bk-cover-link"> 側に持たせる (#233の知見。<img> へ付けると
        // レイアウトによって配置が壊れる)。
        const amazonLinkAttrs = (b) => `href="${esc(b.amazonUrl)}" target="_blank" rel="nofollow sponsored noopener"`;
        return {
            esc, attr: esc,
            cover: (b) => {
                if (!b) return '';
                const img = b.productImage
                    ? `<img class="bk-cover" loading="lazy" src="${esc(b.productImage)}" alt="${esc(b.title)}（Amazonで見る）">`
                    : `<div class="bk-cover cover-ph">${esc(b.title)}</div>`;
                return `<a class="bk-cover-link" ${amazonLinkAttrs(b)}>${img}</a>`;
            },
            title: (b) => `<p class="bk-title"><a ${amazonLinkAttrs(b)}>${esc(b.title)}</a></p>`,
            author: (b) => b.authors ? `<p class="bk-author">${esc(b.authors)}</p>` : '',
            shortMemo: (b) => b.shortMemo ? `<p class="bk-memo">${esc(b.shortMemo)}</p>` : '',
            longMemo: (html) => html ? `<div class="bk-detail">${html}</div>` : '',
            // 星は文字記号 (★U+2605/☆U+2606)。末尾に text presentation selector (U+FE0E) を付け、
            // 環境依存でカラー絵文字フォントに差し替わる (配色トークンが効かず黒/黄配色で浮く) のを抑止する。
            // 塗り/空を別 span にして配色トークンで塗り分ける (var(--acc) 塗り・var(--sub) 空)。
            // 数値は aria-label で伝え、星文字自体は装飾として隠す (スクリーンリーダーが
            // 「星、星、星、星なし星…」と5個読み上げるのを避ける)。評価0(未評価)は描画しない。
            rating: (b) => b.rating ? `<p class="bk-rating" aria-label="評価 ${b.rating}/5"><span aria-hidden="true"><span class="bk-star-filled">${'★︎'.repeat(b.rating)}</span><span class="bk-star-empty">${'☆︎'.repeat(5 - b.rating)}</span></span></p>` : ''
        };
    }

    // ===== データ解決 =====

    // 記事に出せる本の一覧 (イシュー#669): library − exclusions (06 の all.json と同じ式)。除外した本は、
    // 記事に置いたままでも出さない (記事のデータは書き換えない＝除外を取り消すと次の生成から戻る)。
    // 公開 (exporter・loadAll)・キャンバス・プレビュー (_artBuildPreviewState) はどれも build() からここを通る。
    static publishableLibMap(state) {
        const excluded = new Set((state && state.exclusions && state.exclusions.excludedASINs) || []);
        const books = (state && state.library && state.library.books) || [];
        return new Map(books.filter(b => b && !excluded.has(b.asin)).map(b => [b.asin, b]));
    }

    _resolveBookData(asin, libMap, state, linkOpts) {
        const lib = libMap.get(asin);
        if (!lib) return null;
        const effAsin = lib.updatedAsin || lib.asin;
        const note = (state.notes && state.notes[asin]) || {};
        // 短文メモ: ALL のみ (2026-06-20: 本棚 override 廃止, ADR-007)。hideMemo は ALL memo の opt-out
        const shortMemo = note.hideMemo ? '' : (note.memo || '');
        // 評価は ALL のみで本棚スコープを持たない (ADR-007)。短文メモと同じ note から読む。
        const rating = Number.isInteger(note.rating) && note.rating >= 1 && note.rating <= 5 ? note.rating : 0;
        return {
            asin, title: lib.title || '', authors: lib.authors || '',
            productImage: lib.productImage || '',
            shortMemo,
            rating,
            detailMemo: '', // 後で async 解決
            _hasDetail: !!(note.hasDetailMemo && !note.hideDetailMemo),
            amazonUrl: this._amazonUrl(effAsin, linkOpts)
        };
    }

    _shelfBooks(shelfKey, state) {
        const metas = (state.bookshelvesMeta && state.bookshelvesMeta.bookshelves) || [];
        const meta = metas.find(m => m.slug === shelfKey || m.internalId === shelfKey);
        if (!meta) return [];
        if (meta.slug === 'all' || meta.isSpecial) return (state.allBookshelf && state.allBookshelf.books) || [];
        const file = state.bookshelfFiles && state.bookshelfFiles[meta.internalId];
        return (file && file.books) || [];
    }

    // 記事のブロック列を蔵書データへ解決する。detailMemo (長文メモ) は表示対象のものだけ非同期で埋める。
    // onProgress({done,total}) は長文メモを1冊読むごとに呼ばれる (イシュー#143・プレビューの進捗表示用)。
    // 副作用のみで戻り値・出力HTMLには影響しない (実publish側で渡さなければ従来どおり)。
    async _resolveBlocks(article, state, libMap, linkOpts, onProgress) {
        const resolved = [];
        const detailTargets = []; // { bookData, needed:bool } を async 読み込み後に埋める

        for (const block of (article.blocks || [])) {
            if (block.type === 'text') {
                resolved.push({ type: 'text', block });
                continue;
            }
            if (block.type === 'book') {
                const bookData = this._resolveBookData(block.asin, libMap, state, linkOpts);
                if (bookData && block.show.longMemo && bookData._hasDetail) detailTargets.push(bookData);
                resolved.push({ type: 'book', block, bookData });
                continue;
            }
            if (block.type === 'shelf') {
                // 本棚ブロックの配置は長文メモを選べない (イシュー#238) → detailMemo の読み込み対象にしない
                // (show.longMemo は保存されなくなったが、読み込む/参照しないことを明示するため条件自体を持たない)。
                const items = (block.items || []).map(placement => {
                    const bookData = this._resolveBookData(placement.asin, libMap, state, linkOpts);
                    return { placement, bookData };
                });
                resolved.push({ type: 'shelf', block, items });
            }
        }

        const total = detailTargets.length;
        // stage: 'reading'|'rendering'|'assembling' (イシュー#153・段階が画面に残るようにする)。
        const report = (done) => { if (typeof onProgress === 'function') onProgress({ stage: 'reading', done, total }); };
        if (total > 0) report(0);
        let done = 0;
        const adapterKind = this._adapterKindLabel();
        for (const bookData of detailTargets) {
            const asin = bookData.asin;
            const fetchStartAt = Date.now();
            // イシュー#156: 容疑者②(実アダプタ経由のfetchハング)を「fetch発行」「Response受領(ヘッダ到達)」
            // 「ボディ読み切り完了」の3点に分けて計測する。ヘッダは即返りボディだけが止まる罠 (ADR-081で
            // 現行の fetchText/fetchJSON 自体は対策済みと確認済み) が万一別経路で再発しても、reading の
            // どのphaseで止まったかが画面/ログから読める。
            if (typeof onProgress === 'function') onProgress({ stage: 'reading', done, total, phase: 'fetch-start', asin, adapterKind });
            try {
                const text = await this.app.storage.readBookMemo(bookData.asin, bookData.title, {
                    onHeaders: () => { if (typeof onProgress === 'function') onProgress({ stage: 'reading', done, total, phase: 'headers', asin, adapterKind, elapsedMs: Date.now() - fetchStartAt }); },
                    onBody: () => { if (typeof onProgress === 'function') onProgress({ stage: 'reading', done, total, phase: 'body-done', asin, adapterKind, elapsedMs: Date.now() - fetchStartAt }); }
                });
                if (text != null) bookData.detailMemo = PublishArticleGenerator.stripFrontmatter(text);
            } catch (_) {
                // 読み込み失敗 (タイムアウト含む, イシュー#134) はそのブロックのメモを空のままにする
                // (ページ全体は落とさない)。失敗があったこと自体は _detailMemoFailed で呼び出し元に伝える。
                bookData._detailMemoFailed = true;
            }
            done++;
            report(done);
        }

        return resolved;
    }

    // ===== ブロック HTML =====

    _onMarkdownDegraded() { this._markdownDegradedInBuild = true; }

    _renderTextBlock(resolved) {
        const html = PublishArticleGenerator.markdownToHtml(resolved.block.markdown, { onDegraded: () => this._onMarkdownDegraded() });
        const shifted = PublishArticleGenerator.shiftHtmlHeadings(html, ARTICLE_HEADING_LEVEL.textBlock);
        return shifted ? `<section class="blk blk-text">${shifted}</section>` : '';
    }

    _renderBookBlock(resolved, h) {
        const { block, bookData } = resolved;
        if (!bookData) return '';
        const longMemoHtml = (block.show.longMemo && bookData.detailMemo)
            ? PublishArticleGenerator.shiftHtmlHeadings(
                PublishArticleGenerator.markdownToHtml(bookData.detailMemo, { onDegraded: () => this._onMarkdownDegraded() }), ARTICLE_HEADING_LEVEL.detailMemo)
            : '';
        return `<section class="blk blk-book">
${h.cover(bookData)}
<div class="blk-book-body">
${h.title(bookData)}
${h.author(bookData)}
${block.show.rating ? h.rating(bookData) : ''}
${block.show.shortMemo ? h.shortMemo(bookData) : ''}
${h.longMemo(longMemoHtml)}
</div>
</section>`;
    }

    // イシュー#161: shelfブロック内部 (items.map の各要素・テンプレ結合) を段階として出す。
    // block-start～block-done の間がブラックボックスだった (#153のO(n²)劣化・不明なハングの両方が
    // ここに埋もれうる)ため、items が空でも "shelf-items-start"(itemsTotal:0) は必ず発火する＝
    // 「この段階に来ているか」自体が、items空のはずなのに来ていない異常を検知する材料になる。
    _renderShelfBlock(resolved, h, onProgress, blockIndex) {
        const { items } = resolved;
        const report = (phase, extra) => { if (typeof onProgress === 'function') onProgress({ stage: 'rendering', done: 0, total: 0, phase, blockIndex, blockType: 'shelf', ...extra }); };
        report('shelf-items-start', { itemsTotal: items.length });
        const tiles = items.map(({ placement, bookData }, itemIndex) => {
            if (!bookData) { report('shelf-item-done', { itemIndex, itemsTotal: items.length }); return ''; }
            // 本棚ブロックの配置は長文メモを選べない (イシュー#238) → .bk-detail は出さない。これで
            // count/card レイアウトで .bk-memo と .bk-detail が同じ grid-area:memo に重なる問題は
            // 本棚側では起きなくなる (本ブロック側の同問題は別イシュー・07 残検討事項)。
            const tile = `<div class="bk">
${h.cover(bookData)}
${h.title(bookData)}
${h.author(bookData)}
${placement.show.rating ? h.rating(bookData) : ''}
${placement.show.shortMemo ? h.shortMemo(bookData) : ''}
</div>`;
            report('shelf-item-done', { itemIndex, itemsTotal: items.length });
            return tile;
        }).join('');
        report('shelf-assemble-done', { itemsTotal: items.length });
        return `<section class="blk blk-shelf"><div class="shelf">${tiles}</div></section>`;
    }

    // イシュー#160: 元は同期 .map() だった (呼び出し元は build() の1箇所のみ・戻り値は変わらない)。
    // ブロックごとに await _yieldToEventLoop() でマクロタスクへ戻り、Markdown変換 (#153のO(n²)劣化が
    // 実際に起きる区間) が重い記事でも、ブロック境界で画面へ進捗が反映される機会を保証する。
    async _renderBlocks(resolvedBlocks, onProgress, onTimerLag) {
        // イシュー#161: _helpers() 自体は _renderBlocks 冒頭で1回しか呼ばれない(静的解析・実測とも
        // 軽量と確認済みだが、依頼#161-3の「そこが重い可能性も見る」を計装として残す)。
        if (typeof onProgress === 'function') onProgress({ stage: 'rendering', done: 0, total: 0, phase: 'helpers-start' });
        const h = this._helpers();
        if (typeof onProgress === 'function') onProgress({ stage: 'rendering', done: 0, total: 0, phase: 'helpers-ready' });
        const parts = [];
        // イシュー#163: onTimerLag は onProgress と別経路(呼び出し元は trace へ直接積むだけにし、
        // 画面表示の lastProgress/段階経過時刻には影響させない設計＝呼び出し元の責務、②指摘)。
        // buildId は build() 1回・記事1件のレンダリングごとに一意＝タイマー凍結からの復帰で通知が
        // 次のビルド開始後まで遅延しても、集計(timerLag)はこの呼び出しローカルのため混ざらない。
        const buildId = ++_timerLagBuildSeq;
        const timerLag = { yields: 0, fired: 0, pending: 0, maxLagMs: 0, overCount: 0 };
        for (let blockIndex = 0; blockIndex < resolvedBlocks.length; blockIndex++) {
            const r = resolvedBlocks[blockIndex];
            // イシュー#156: 各ブロックのMarkdown→HTML変換 (#153のO(n²)劣化が実際に起きる区間) の
            // 開始/完了をブロック index+種別つきで計測する。
            if (typeof onProgress === 'function') onProgress({ stage: 'rendering', done: 0, total: 0, phase: 'block-start', blockIndex, blockType: r.type });
            let html = '';
            if (r.type === 'text') html = this._renderTextBlock(r);
            else if (r.type === 'book') html = this._renderBookBlock(r, h);
            else if (r.type === 'shelf') html = this._renderShelfBlock(r, h, onProgress, blockIndex);
            if (html && this._markBlocks) html = html.replace('<section ', `<section data-art-idx="${blockIndex}" `);
            if (html) parts.push(html);
            if (typeof onProgress === 'function') onProgress({ stage: 'rendering', done: 0, total: 0, phase: 'block-done', blockIndex, blockType: r.type });
            // イシュー#161: block-done後・次ブロックへ進む前のyield待ち区間を段階として出す。
            // yield-start は発火するがそれに対応する yield-done が来ない場合、そのブロックの
            // yield待ちで止まっている(setTimeout(0)不発火=タイマー飢餓)ことが trace から分かる。
            if (typeof onProgress === 'function') onProgress({ stage: 'rendering', done: 0, total: 0, phase: 'yield-start', blockIndex, blockType: r.type });
            timerLag.yields++;
            timerLag.pending++;
            const resumedBy = await _yieldToEventLoop((lagMs) => {
                timerLag.fired++;
                timerLag.pending--;
                if (lagMs > timerLag.maxLagMs) timerLag.maxLagMs = lagMs;
                if (lagMs > ART_TIMER_LAG_EVENT_MS) {
                    timerLag.overCount++;
                    if (typeof onTimerLag === 'function') onTimerLag({ phase: 'timer-lag', buildId, blockIndex, blockType: r.type, yieldIndex: blockIndex, lagMs });
                }
            });
            if (typeof onProgress === 'function') onProgress({ stage: 'rendering', done: 0, total: 0, phase: 'yield-done', blockIndex, blockType: r.type, resumedBy });
        }
        // イシュー#163 差し戻し(実測): summaryをforループ完了直後の同期スナップショットのまま
        // 確定すると、直近ブロックのraceに負けたsetTimeoutがまだキューで順番待ちなだけ(構造的な
        // 測定タイミングのずれ)でも pending>0 になり、実ブラウザの重い記事(20ブロック)で
        // 誤って「タイマーが止まっている」と読める値が出ることを実測で確認した(pending=1/20・
        // maxLagMs=24msの完全な健全ケースでconsole.warnが誤発火)。pending/overCountに比率や
        // 下限を設けるのは実測タイミングのずれを閾値という名の定数で覆い隠す対症療法になる
        // (記事構成が変われば再現しない・根拠がない)ため採らない。
        // 「_yieldToEventLoop()をあと1回だけ挟む」も実測したが解消しなかった(重い記事で
        // pending=1のまま)。原因はターン数ではなく実経過時間だった: MessageChannelのpostMessage
        // 配送はsub-ms(健全時のyieldがほぼ即復帰する実測どおり)で完了するため、1回追加してもほぼ
        // 実時間が経過しない。対してブラウザのネストしたタイマーには最小遅延クランプ(Chromiumで
        // 概ね4ms前後)があり、直近で登録された setTimeout(0) はそのクランプ時間が経過するまで
        // 発火できない。そのため「あと1回」という回数ベースの対処(2回・3回と積むのも同じ性質)では
        // 効かず、実経過時間そのものを稼ぐ必要がある。
        // 対処: pendingが0になるか実時間で SETTLE_BUDGET_MS を使い切るまで、_yieldToEventLoop()を
        // 繰り返す(集計対象外・resumedBy/lagMsは診断しない)。各yieldはMessageChannel側で即復帰する
        // ため、setTimeoutが完全に凍結していてもここでハングしない(凍結時はpendingが0にならないまま
        // 実時間の猶予を使い切って抜ける＝「止まっている」がそのまま維持される、既存のMC復帰効果は
        // 変えない)。ループ回数の上限は暴走防止の安全弁であって診断の閾値ではない。
        const SETTLE_BUDGET_MS = 20; // Chromiumのネストしたタイマー最小クランプ(~4ms)に十分な余裕
        const SETTLE_MAX_ITERATIONS = 1000; // 安全弁(実時間の猶予とは別に、万一の暴走を打ち切る)
        const settleDeadline = Date.now() + SETTLE_BUDGET_MS;
        let settleIterations = 0;
        while (timerLag.pending > 0 && Date.now() < settleDeadline && settleIterations < SETTLE_MAX_ITERATIONS) {
            settleIterations++;
            await _yieldToEventLoop();
        }
        // build 完了時点の集計を必ず1件出す(閾値超えが無い健全時も含む)。「maxLagMsが小さく
        // pending=0」と読めることそのものが「タイマーは止まっていなかった」の証拠になる。
        if (typeof onTimerLag === 'function') {
            onTimerLag({ phase: 'timer-lag-summary', buildId, yields: timerLag.yields, fired: timerLag.fired, pending: timerLag.pending, maxLagMs: timerLag.maxLagMs, overCount: timerLag.overCount });
        }
        return parts.join('\n');
    }

    // ===== HTML シェル =====

    _wrapDoc(article, publisher, body, opts = {}) {
        const esc = PublishArticleGenerator.esc;
        const theme = PublishArticleStore.normalizeTheme(article.theme);
        const pageHasAds = !!opts.pageHasAds;
        const siteHasAffiliate = !!opts.siteHasAffiliate;
        const ogImage = opts.ogImage || '';   // 自前生成 og.png の絶対 URL (無ければ画像なし・ADR-098)
        const ogDescription = opts.ogDescription || '';
        const ogType = opts.ogType || 'article';   // 記事=article(既定)。一覧ページ(_indexHtml)はwebsiteを渡す(T11・イシュー#335)
        const jsonLd = opts.jsonLd || null;   // 構造化データ(T11)。呼び出し側が型(Article/CollectionPage等)ごとに組み立てたオブジェクトをそのまま埋め込む
        const canonical = opts.canonical || '';
        // v2 の印の形 (イシュー#966・#959 の契約): push の道の記事だけ。名前を焼かない＝
        // 頭に印・<title> は題だけ・og:site_name は印 pp:head・©の名前は印 pp:name・書き手の行と箱は空の印 (CSS は置く)。
        const v2 = !!opts.v2;
        const updated = PublishArticleGenerator._fmtDate(opts.updatedAt);
        const year = PublishArticleGenerator._year(opts.updatedAt);
        const reportSubject = encodeURIComponent(`[通報] Asayake Reads 公開記事 ${opts.reportRef || ''}`.trim());
        // ハブ公開の記事・本棚トップ (索引に載る・ADR-099): 「通報」= ハブのオリジンにある通報専用ページ
        // (/report?target=…・Google ログインはそのページ上で行い、アプリ(bookshelf側)には遷移しない。イシュー#408)
        // と「連絡先」= メール (異議申立て用)。それ以外 (自前公開) は従来どおり mailto の「このページを通報」のみ
        // (ハブは自前公開を審査しないため、通報専用ページに対象記事が無い)。
        const reportLinks = opts.reportHubUrl
            ? `<a href="${PublishArticleGenerator.esc(opts.reportHubUrl)}" target="_blank" rel="noopener">通報</a>　<a href="mailto:asayake.hahero@gmail.com?subject=${reportSubject}">連絡先</a>`
            : `<a href="mailto:asayake.hahero@gmail.com?subject=${reportSubject}">このページを通報</a>`;
        // プラグインの公開スナップショット (純データ) をコアが esc 済み HTML 片にしたもの (ADR-042)。
        // サイト単位の加算スロット。全記事 + index (この _wrapDoc 経由) に一括で出る。
        const pluginFooter = opts.pluginFooter || '';

        // 読者→本棚/ハブ/アプリの導線 (イシュー#345 A案→#408 で記事のみ撤去)。記事ページはリンク不要の
        // 決裁 (#408・ハヘロ指示2026-11-01) により ctaSiteUrl を渡さなくなった (常に空)。本棚トップ自身は
        // 1ユーザー1枚で記事とは役割が違うため ctaHubTopUrl (ハブ /top) の導線を引き続き残す。
        // どちらも無ければ (未確定 URL・自前公開で /top が無い場合等) CTA 無し＝Powered by のみの従来どおり。
        const ctaSiteUrl = String(opts.ctaSiteUrl || '');
        const ctaHubTopUrl = String(opts.ctaHubTopUrl || '');
        const ctaPrimary = ctaSiteUrl
            ? `<a class="pub-cta-primary" href="${esc(ctaSiteUrl)}" target="_blank" rel="noopener">${esc(PublishArticleGenerator.CTA_TO_SITE_TEXT(publisher))}</a>`
            : (ctaHubTopUrl ? `<a class="pub-cta-primary" href="${esc(ctaHubTopUrl)}" target="_blank" rel="noopener">${esc(PublishArticleGenerator.CTA_TO_HUB_TOP_TEXT)}</a>` : '');
        const ctaHtml = ctaPrimary
            ? `<p class="pub-cta">${ctaPrimary}<a class="pub-cta-secondary" href="${PublishArticleGenerator.APP_URL}" target="_blank" rel="noopener">${esc(PublishArticleGenerator.CTA_TO_APP_TEXT)}</a></p>`
            : '';

        const tagsHtml = (article.tags || []).length
            ? `<ul class="tags">${article.tags.map(t => `<li class="tag">${esc(t)}</li>`).join('')}</ul>` : '';

        // 景表法 (ステマ規制): 実アフィリンクを含む記事は、クリック前に「広告」と分かるよう本文冒頭に明示する
        const adNoticeTop = pageHasAds
            ? `<p class="pub-ad-top"><span class="pub-ad-tag">広告</span>Amazon アソシエイトのリンクを含みます</p>` : '';
        const affiliateStanding = siteHasAffiliate
            ? `<p class="pub-affiliate">当サイトは Amazon アソシエイト・プログラムに参加しており、リンク経由の適格販売により収益を得る場合があります。</p>`
            : '';

        const head = [
            '<meta charset="utf-8">',
            '<meta name="viewport" content="width=device-width,initial-scale=1">',
            // 公開ページは「JS が動かない」前提で安全性が成立する (ADR-032・09 §10.7)。GitHub Pages はヘッダを
            // 付けられないため、出力自体に CSP meta を埋めてどの公開先でも script を無効化する。
            `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src https: data:; style-src 'unsafe-inline'; font-src https: data:; base-uri 'none'; form-action 'none'">`,
            v2 ? `<title>${esc(article.title)}</title>` : `<title>${esc(article.title)} — ${esc(publisher)}</title>`,
            `<meta name="robots" content="${opts.noindex ? 'noindex,nofollow' : 'index,follow'}">`,
            `<link rel="icon" href="${PublishArticleGenerator.FAVICON}">`,
            canonical ? `<link rel="canonical" href="${esc(canonical)}">` : '',
            ogDescription ? `<meta name="description" content="${esc(ogDescription)}">` : '',
            `<meta property="og:title" content="${esc(article.title)}">`,
            `<meta property="og:type" content="${esc(ogType)}">`,
            v2 ? '<!--pp:head--><!--/pp:head-->' : `<meta property="og:site_name" content="${esc(publisher)} の本棚">`,
            canonical ? `<meta property="og:url" content="${esc(canonical)}">` : '',
            ogDescription ? `<meta property="og:description" content="${esc(ogDescription)}">` : '',
            ogImage ? `<meta property="og:image" content="${esc(ogImage)}">` : '',
            ogImage ? `<meta property="og:image:width" content="${PublishArticleGenerator.OG_IMAGE_WIDTH}">` : '',
            ogImage ? `<meta property="og:image:height" content="${PublishArticleGenerator.OG_IMAGE_HEIGHT}">` : '',
            ogImage ? `<meta property="og:image:alt" content="${esc(article.title)}">` : '',
            ogImage ? `<meta name="twitter:card" content="summary_large_image">` : '<meta name="twitter:card" content="summary">',
            `<meta name="twitter:title" content="${esc(article.title)}">`,
            ogDescription ? `<meta name="twitter:description" content="${esc(ogDescription)}">` : '',
            ogImage ? `<meta name="twitter:image" content="${esc(ogImage)}">` : '',
            // 構造化データ (T11・イシュー#335)。</ を \u003c でエスケープし、title等のユーザ入力に
            // "</script>" が含まれていてもスクリプトタグが早期終了しないようにする。
            jsonLd ? `<script type="application/ld+json">${JSON.stringify(jsonLd).replace(/</g, '\\u003c')}</script>` : ''
        ].filter(Boolean).join('\n');

        const ppCss = typeof PublicProfile !== 'undefined'
            ? `${(v2 || opts.bylineHtml) ? `\n${PublicProfile.BYLINE_CSS}` : ''}${(v2 || opts.authorBoxHtml) ? `\n${PublicProfile.AUTHOR_BOX_CSS}` : ''}` : '';
        const bylineMark = v2 ? '<!--pp:byline--><!--/pp:byline-->\n' : (opts.bylineHtml ? `<!--pp:byline-->${opts.bylineHtml}<!--/pp:byline-->\n` : '');
        const authorBoxMark = v2 ? '<!--pp:authorBox--><!--/pp:authorBox-->\n' : (opts.authorBoxHtml ? `<!--pp:authorBox-->${opts.authorBoxHtml}<!--/pp:authorBox-->\n` : '');
        const rightsName = v2 ? '<!--pp:name--><!--/pp:name-->' : esc(publisher);
        return `<!doctype html>${v2 ? '\n<!--pp:v2-->' : ''}
<html lang="ja" data-layout="${esc(theme.layout)}" data-color="${esc(theme.color)}">
<head>
${head}
<style>${PublishArticleGenerator.colorTokensCss(theme.color)}
${ARTICLE_BASE_CSS}
${PublishArticleGenerator.layoutCss(theme.layout)}${ppCss}</style>
</head>
<body>
<article class="article">
<h1>${esc(article.title)}</h1>
${bylineMark}${tagsHtml}
${adNoticeTop}
${body}
${authorBoxMark}</article>
<footer class="pub-footer">
${affiliateStanding}
${pluginFooter}
<p class="pub-rights">© ${year} ${rightsName}　｜　書影・書誌情報は Amazon / Google 提供。掲載の感想・評価は発行者個人のものです。</p>
${updated ? `<p class="pub-updated">最終更新 ${esc(updated)}</p>` : ''}
${ctaHtml}
<p class="pub-powered">Powered by <a href="${PublishArticleGenerator.APP_URL}" target="_blank" rel="noopener">AsayakeBookshelf</a></p>
<p class="pub-legal"><a href="${PublishArticleGenerator.APP_URL}legal/terms.html" target="_blank" rel="noopener">利用規約</a>　<a href="${PublishArticleGenerator.APP_URL}legal/privacy.html" target="_blank" rel="noopener">プライバシーポリシー</a>　${reportLinks}</p>
</footer>
</body>
</html>`;
    }

    /**
     * 自分のページ (一覧) の並べ方 (イシュー#909): ハブの /top (created_at DESC) と同じ決まりに揃える。
     * 初めて公開した時刻 publishedAt が新しい順。同じ時刻 (まとめて公開) の記事は、渡された順 (記事の控え＝
     * アプリで作った順) の逆＝後に作った記事が先。publishedAt が無い (0) 記事は末尾 (その中も後に作った記事が先)。
     * 入力の配列も要素も書き換えない (新しい配列を返す)。
     */
    // カードの見た目 (イシュー#909 B): /top のカード (.card) と同じ値。色は自分のページの色の名前。
    // 幅 390 では1列 (minmax 280px)。記事のページの .tags .tag (丸い枠) はカードの中では打ち消す。
    static get INDEX_CARD_CSS() {
        return `.index-list{list-style:none;padding:0;margin:32px 0;display:grid;grid-template-columns:repeat(auto-fill,minmax(280px,1fr));gap:12px}
.index-list>li:not(.card){padding:16px 0;color:var(--sub)}
.index-list .card{background:var(--surface);border:1px solid var(--line);border-radius:10px;overflow:hidden;display:flex;flex-direction:column}
.index-list .card .cover{display:block;width:100%;height:auto;aspect-ratio:1200/630;object-fit:contain;background:var(--bg)}
.index-list .card .cover-link{display:block}
.index-list .card-body{padding:12px 14px 14px;display:flex;flex-direction:column;flex:1 1 auto}
.index-list .card h2{font-size:16px;font-weight:700;margin:0 0 6px;display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:2;line-clamp:2;overflow:hidden;overflow-wrap:anywhere}
.index-list .card h2 a{color:var(--txt);text-decoration:none;font-weight:700}
.index-list .card h2 a:hover{text-decoration:underline}
.index-list .card .desc{font-size:14px;color:var(--sub);margin:0 0 8px;display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:2;line-clamp:2;overflow:hidden;overflow-wrap:anywhere}
.index-list .card .tags{display:block;margin:0;font-size:13px}
.index-list .card .tags .tag{display:inline;padding:0;border:0;background:none;border-radius:0;color:var(--acc);text-decoration:none;margin-right:8px;font-weight:400;font-size:13px}
.index-list .card .tags a.tag:hover{text-decoration:underline}`;
    }

    static sortIndexItems(items) {
        if (!Array.isArray(items)) return [];
        const at = (a) => { const n = Number(a && a.publishedAt); return Number.isFinite(n) && n > 0 ? n : 0; };
        return items.map((a, i) => ({ a, i, t: at(a) }))
            .sort((x, y) => (y.t - x.t) || (y.i - x.i))
            .map(x => x.a);
    }

    /**
     * 自分のページ (一覧) の記事のカード (イシュー#909 B): 読む場の /top のカードと同じ並び
     * ＝絵・題 (h2>a)・説明・タグ。書いた人の行は出さない (自分のページなので)。
     * 絵は記事の og.png (./<publicId>/og.png?v=<ogHash>・ogHash が無ければ ?v= なし)。説明・タグは在る時だけ。
     * タグはハブの /top (hubTopUrl) が在る時だけ /top?tag= へのリンク、無い (GitHub) 時は字だけ。
     * 絵は題と同じ行き先の a.cover-link で包む (イシュー#912・/top と同じ)。Tab と読み上げには出さない (tabindex=-1・aria-hidden)。
     */
    static indexCardHtml(a, { esc = PublishArticleGenerator.esc, hubTopUrl = '' } = {}) {
        const pid = esc(a.publicId);
        const v = typeof a.ogHash === 'string' && a.ogHash ? `?v=${encodeURIComponent(a.ogHash)}` : '';
        const desc = String(a.description || '').trim();
        const tags = (Array.isArray(a.tags) ? a.tags : []).map(t => String(t).trim()).filter(Boolean);
        const tagHtml = tags.map(t => hubTopUrl
            ? `<a class="tag" href="${esc(`${hubTopUrl}?tag=${encodeURIComponent(t)}`)}">#${esc(t)}</a>`
            : `<span class="tag">#${esc(t)}</span>`).join(' ');
        return `<li class="card">
<a class="cover-link" href="./${pid}/" tabindex="-1" aria-hidden="true"><img class="cover" src="./${pid}/og.png${v}" alt="" loading="lazy" width="1200" height="630"></a>
<div class="card-body">
<h2><a href="./${pid}/">${esc(a.title)}</a></h2>
${desc ? `<p class="desc">${esc(desc)}</p>\n` : ''}${tagHtml ? `<p class="tags">${tagHtml}</p>\n` : ''}</div>
</li>`;
    }

    _indexHtml(publisher, links, opts = {}) {
        const esc = PublishArticleGenerator.esc;
        // 並べるのはここ1か所 (イシュー#909): 記事ごとの公開・取り消し・反映・全記事の出し直しの全部の道が通る
        const articleLinks = PublishArticleGenerator.sortIndexItems(links);
        const items = articleLinks.map(a => PublishArticleGenerator.indexCardHtml(a, { esc, hubTopUrl: opts.ctaHubTopUrl || '' })).join('\n');
        // プロフィールの帯 (イシュー#808): 呼び手 (公開) が opts.publicProfile を渡した時だけ出す
        // (切り替え bookshelf.flag.pubProfile を切ると渡さない＝今と同じ出力)。規則は js/public-profile.js。
        const PP = (typeof PublicProfile !== 'undefined') ? PublicProfile : null;
        // アイコン (イシュー#814): opts.publicAvatarV (公開で置く avatar-<v>.png の版) が在る時だけ画像を出す。
        const band = (PP && opts.publicProfile) ? PP.bandHtml(publisher, opts.publicProfile, esc, opts.publicAvatarV || '') : '';
        const body = `${band}<ul class="index-list">${items || '<li>公開記事がありません</li>'}</ul>`;
        const css = `${band ? PP.BAND_CSS + '\n' : ''}${PublishArticleGenerator.INDEX_CARD_CSS}`;
        const updatedAt = articleLinks.reduce((m, a) => Math.max(m, a.updatedAt || 0), 0);
        // 本棚トップの配色 (ADR-144・イシュー#408 案A): layoutは一覧ページのため対象外(常に既定)、
        // colorだけ opts.siteThemeColor (PublishArticleStore.saveSiteTheme で保存したサイト設定) を使う。
        // 未設定なら normalizeTheme のフォールバック(既定配色)になる。
        const indexArticle = { title: `${publisher} の本棚`, tags: [], theme: { color: opts.siteThemeColor || '' } };
        const indexCanonical = opts.siteBaseUrl ? `${String(opts.siteBaseUrl).replace(/\/+$/, '')}/` : '';
        // 一覧ページなので og:type は article ではなく website (T11・イシュー#335で修正)。
        // ogDescription/ogImage は本棚ごとの個別生成ではなく、全ページ共通のブランド画像・仮の説明文を使う
        // (決裁B案。文言は2026-10-24 ②判断でPROVISIONAL_DESCRIPTIONへ統一＝コンセプトが固まったら差し替える)。
        const indexOgDescription = PublishArticleGenerator.PROVISIONAL_DESCRIPTION;
        const doc = this._wrapDoc(indexArticle, publisher, body, {
            siteHasAffiliate: !!opts.siteHasAffiliate,
            canonical: indexCanonical,
            updatedAt,
            reportRef: opts.reportRef || '',
            pluginFooter: opts.pluginFooter || '',
            // ctaSiteUrl は渡さない(自分自身への「もっと見る」は自己参照になるため・イシュー#345 step2 指摘1)。
            // 本棚トップは ctaHubTopUrl (ハブ /top) のみ出す。
            ctaHubTopUrl: opts.ctaHubTopUrl || '',
            // 本棚トップ自身の通報 (イシュー#408): ハブの通報専用ページへのリンク。
            reportHubUrl: opts.reportHubUrl || '',
            ogType: 'website',
            ogDescription: indexOgDescription,
            ogImage: PublishArticleGenerator.SHARED_OG_IMAGE,
            jsonLd: {
                '@context': 'https://schema.org',
                '@type': 'CollectionPage',
                name: `${publisher} の本棚`,
                description: indexOgDescription,
                url: indexCanonical || undefined,
                mainEntity: {
                    '@type': 'ItemList',
                    itemListElement: articleLinks.map((a, i) => ({
                        '@type': 'ListItem',
                        position: i + 1,
                        url: indexCanonical ? `${indexCanonical}${a.publicId}/` : undefined,
                        name: a.title
                    }))
                }
            }
        });
        // index には記事別テーマの CSS だけでなく一覧用の css を追加で差し込む
        return doc.replace('</style>', `${css}</style>`);
    }

    // ===== プライバシーガード (旧 PublishGenerator._detectLeak と同ロジック) =====

    _detectLeak(files, state) {
        const ps = state.privateSettings || {};
        const vault = String(ps.obsidianVaultName || '').trim();
        const sub = String(ps.obsidianSubPath || '').trim();
        const rawNeedles = [];
        if (sub && sub.length >= 4) rawNeedles.push(sub);
        if (sub && sub.length >= 2) rawNeedles.push(`${sub}/`);
        if (vault && sub) rawNeedles.push(`${vault}/${sub}`);
        const needles = [...new Set(rawNeedles.filter(Boolean))];
        const found = new Set();
        for (const f of files) {
            if (f.encoding) continue;   // バイナリ (og.png の base64) は文字列照合の対象外
            for (const n of needles) {
                if (f.content.includes(n)) found.add(`${n} (${f.path})`);
            }
        }
        return [...found];
    }

    // ===== OGP =====

    // アプリ本体の URL。公開記事フッタの「通報」リンクの遷移先 (?report=<記事URL>・ADR-099)。
    static get APP_URL() { return 'https://asayake.org/bookshelf/'; }

    // 公開記事ページ・本棚トップのフッターに出す「読者→本棚/ハブ/アプリ」導線の文言 (イシュー#345 A案)。
    // 【仮の文言】並行中のコンセプト整理イシュー(#344)が未決のため全て仮置き。確定後はここ1箇所を差し替える。
    // 画面には「仮」であることを示す印を出さない(②指摘 2026-10-29: 「（仮）」が本番の利用者に見えてしまう)。
    static get CTA_TO_SITE_TEXT() { return (publisher) => `${publisher} さんの本棚をもっと見る`; }
    static get CTA_TO_HUB_TOP_TEXT() { return 'Asayake Reads で他のユーザーの記事も見る'; }
    static get CTA_TO_APP_TEXT() { return 'AsayakeBookshelf で自分の本棚を作る'; }
    static get OG_IMAGE_WIDTH() { return 1200; }
    static get OG_IMAGE_HEIGHT() { return 630; }
    // 本棚トップ(_indexHtml)・/top 共通のブランドOGP画像の絶対URL (T11・イシュー#335決裁B案)。
    // 記事別の自前生成(ADR-098・og.png)とは別物＝記事ページでは使わない。GitHub Pages配信のicons/を
    // そのまま参照するためサーバ側の追加ホスティングは不要。
    // ?v= は画像を差し替えるたびに上げる (2026-10-24: キャッチ文言・バッジを外しロゴのみに変更)。
    static get SHARED_OG_IMAGE() { return `${PublishArticleGenerator.APP_URL}icons/og-image.png?v=2026102402`; }

    // 仮の説明文 (T11・イシュー#335・2026-10-24 ②判断)。ハヘロ決裁「共有画像のデザインは概ね良いが文言に
    // 課題あり。コンセプトを明確にして宣伝用記事作成などをしながら文言を固める」を受け、固まるまでは
    // 宣伝調を避け機能だけを並べた仮の文言に統一する。index.html の description/og:description/
    // twitter:description/JSON-LDのdescription (4箇所・同一文字列) と同文＝差し替え時は両方を直す。
    static get PROVISIONAL_DESCRIPTION() { return 'Kindle の蔵書を本棚ごとに整理し、メモや評価を付けて、読書記録を公開できるアプリ。'; }

    // og:description: 本文先頭のテキストブロックから約120字 (Markdown 記号は除く)。無ければタグ列、それも無ければ発行者名。
    _ogDescription(article, resolvedBlocks, publisher, { noNameFallback = false } = {}) {
        for (const r of resolvedBlocks || []) {
            if (r.type !== 'text') continue;
            const t = PublishArticleGenerator._plainText(r.block && r.block.markdown);
            if (t) return PublishArticleGenerator._clip(t, 120);
        }
        const tags = (article.tags || []).map(t => String(t).trim()).filter(Boolean);
        if (tags.length) return PublishArticleGenerator._clip(tags.map(t => `#${t}`).join(' '), 120);
        return noNameFallback ? '' : `${publisher} の本棚`;
    }

    static _plainText(md) {
        return String(md == null ? '' : md)
            .replace(/```[\s\S]*?```/g, ' ')
            .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')
            .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
            .replace(/<[^>]*>/g, ' ')
            .replace(/^\s{0,3}(?:#{1,6}|>|[-*+]|\d+[.)])\s+/gm, '')
            .replace(/[*_~`]+/g, '')
            .replace(/\s+/g, ' ')
            .trim();
    }

    static _clip(s, max) {
        const chars = Array.from(s);
        return chars.length > max ? chars.slice(0, max).join('').trimEnd() + '…' : s;
    }

    // ===== 発行者名・OGP の絵の引数 =====

    // 発行者名 (ページの <title>・©・見出し等)。公開名義 (PublicProfile.publishName) → 'マイ本棚'。
    // 公開名義が空なら公開の門 (_runPublishExport) で止まる (イシュー#904)＝'マイ本棚' になるのは取り消しの道と OGP の下見だけ。
    // ハブのアカウント等から名前を作らない (本人の知らないうちに出さない)。
    static publisherName(privateSettings) {
        const ps = privateSettings || {};
        const name = (typeof PublicProfile !== 'undefined')
            ? PublicProfile.publishName(ps)
            : String(ps.publicDisplayName || '').trim();
        return name || 'マイ本棚';
    }

    // 自前の GitHub に置く記事の共有画像に出す名前 (イシュー#1065)。決めるのはこの1か所。
    // 「送り先の設定」の欄 (settings.ogpSiteName) → 空なら一覧の頁の題と同じ「〇〇 の本棚」→ 公開名義も無ければ「マイ本棚」
    // (「マイ本棚 の本棚」にしない。公開名義が無い間は公開の門で止まるので、出るのは下見の絵だけ)。
    static shareImageName(privateSettings) {
        const own = String((privateSettings || {}).ogpSiteName || '').replace(/\s+/g, ' ').trim();
        if (own) return own;
        const name = PublishArticleGenerator.publisherName(privateSettings);
        return name === 'マイ本棚' ? name : `${name} の本棚`;
    }

    // OGP の絵 (PublishOgpImage.layout / render) へ渡す引数を組む唯一の口 (#785)。
    // 公開 (build) と記事の一覧の絵の両方がこれを呼ぶ＝同じ記事・同じ設定なら同じ hash になる。
    // 未公開の記事でも作れる (記事・theme・privateSettings・ハブの設定だけで決まる)。
    // ogpOptions: テスト/検査用の差し替え (createCanvas・logo・siteName)。本番は渡さない。
    // target: 公開先 ('hub'＝Asayake Reads に置く記事は絵にロゴを入れる。置き場は PublishOgpImage.LOGO_BOX・イシュー#1067。
    // それ以外 (自前 GitHub だけ) は右下に shareImageName の字＝利用者が決めた名前か「〇〇 の本棚」・イシュー#1065)。
    static ogpArgs(article, privateSettings, ogpOptions, target) {
        const mark = target === 'hub' ? { logo: 'reads' } : { siteName: PublishArticleGenerator.shareImageName(privateSettings) };
        return {
            article,
            theme: article ? article.theme : undefined,
            opts: { publisher: PublishArticleGenerator.publisherName(privateSettings), ...mark, ...(ogpOptions || {}) }
        };
    }
    // 読む場の名前 (読む場のページの頭と同じ字・ADR-238)
    static get READS_SITE_NAME() { return 'Asayake Reads'; }

    // ===== ビルド =====

    // 書いた人の部品 profile.json の中身 (イシュー#896)。記事の頁 (../ の形) の書き手の行と箱を、build と同じ関数で作る。
    // 公開プロフィールが無い (切り替え pubProfile が切) 時は null＝部品を送らない (ハブは記事の頁を素通しで配る)。
    profilePart({ publisher, publicProfile, avatarV = '', count = 0, hubTopUrl = '', byline = true, authorBox = true } = {}) {
        const PPa = (typeof PublicProfile !== 'undefined') ? PublicProfile : null;
        if (!PPa || !publicProfile) return null;
        const esc = PublishArticleGenerator.esc;
        const name = String(publisher || 'マイ本棚');
        const bylineHtml = byline ? PPa.bylineHtml(name, avatarV, esc) : '';
        const authorBoxHtml = (bylineHtml && authorBox && typeof PPa.authorBoxHtml === 'function')
            ? PPa.authorBoxHtml({ name, avatarV, bio: PPa.normalize(publicProfile).bio, hubTopUrl, hubTopText: PublishArticleGenerator.CTA_TO_HUB_TOP_TEXT, count: String(count), esc })
            : '';
        return { version: 1, name, avatarV: avatarV || '', parts: { byline: bylineHtml, authorBox: authorBoxHtml } };
    }

    async build(articles, opts = {}) {
        // イシュー#268: エディタの閲覧/編集キャンバス用。各ブロックの <section> に元の並び順 (data-art-idx) を付ける。
        // 属性を足すだけ＝レイアウトは変わらない。公開経路 (markBlocks 無し) の出力は従来と同じ。
        this._markBlocks = !!opts.markBlocks;
        // プロフィールのアイコン (イシュー#814): 公開が opts.publicAvatar ({v,png}) を渡した時だけ。検査を通らない物は無い扱い。
        // 渡さない時 (プレビュー・切り替え bookshelf.flag.pubAvatar が切) の出力は #808 の時と同じ。
        const PPa = (typeof PublicProfile !== 'undefined') ? PublicProfile : null;
        const avatar = (PPa && opts.publicAvatar) ? PPa.normalizeAvatar(opts.publicAvatar) : null;
        const avatarV = avatar ? avatar.v : '';
        // push の道 (イシュー#966): 記事の頁を v2 の印の形で作る (名前を焼かない)。一覧・アイコン・profile.json は出さない。
        const v2 = !!opts.v2;
        // 初めて公開した時刻の控え (イシュー#909): { <記事id>: publishedAt }。全記事の出し直しの道で、一覧を
        // 記事ごとの公開と同じ時刻で並べるために渡される。無い記事は lastBuiltAt (今までと同じ)。
        const pubAtById = (opts.publishedAtById && typeof opts.publishedAtById === 'object') ? opts.publishedAtById : null;
        const raw = (opts.state) || (await this.app.storage.loadAll()) || {};
        const state = {
            library: raw.library || { books: [] },
            bookshelvesMeta: raw.bookshelvesMeta || { bookshelves: [] },
            allBookshelf: raw.allBookshelf || { books: [] },
            bookshelfFiles: raw.bookshelfFiles || {},
            notes: raw.notes || {},
            privateSettings: raw.privateSettings || {},
            exclusions: raw.exclusions || { excludedASINs: [] }
        };
        const libMap = PublishArticleGenerator.publishableLibMap(state);
        const ps = state.privateSettings || {};
        const publisher = PublishArticleGenerator.publisherName(ps);

        const siteBaseUrl = String(opts.siteBaseUrl || '').replace(/\/+$/, '');

        // Amazon リンク方式 (旧 PublishGenerator と同じ規約・ADR-033/034追補)
        const target = opts.target === 'hub' ? 'hub' : 'github';
        const ownTag = ps.affiliateId || '';
        let siteId = '';
        if (target === 'hub') {
            siteId = String(opts.siteId || '').trim();
            if (!siteId) { const m = siteBaseUrl.match(/\/public\/([^/]+)/); if (m) siteId = decodeURIComponent(m[1]); }
        }
        const useGo = target === 'hub' && !!siteId;
        const linkOpts = useGo
            ? { goBase: `/go/${encodeURIComponent(siteId)}` }
            : { tag: target === 'github' ? ownTag : '' };
        const monetized = useGo ? true : (target === 'github' ? !!ownTag : false);
        const siteHasAffiliate = monetized;
        const reportRef = siteId ? `siteId=${siteId}` : siteBaseUrl;

        // 通報は、ハブのオリジンにある通報専用ページで受け付ける (アプリ(asayake.org/bookshelf/)には遷移しない・
        // イシュー#408・ハヘロ決裁2026-11-01「B」)。/public のユーザー公開ページ自体の CSP は ADR-032 のまま
        // 変えず、GIS ログイン・Turnstile 相当の script はこの専用ページ (サーバが配信) だけに閉じ込める。
        // 自前公開(github)はハブに索引が無く通報専用ページで扱えないため、従来どおり mailto のみに倒す。
        let hubOrigin = '';
        if (target === 'hub' && siteBaseUrl) {
            try { hubOrigin = new URL(siteBaseUrl).origin; } catch (_) { hubOrigin = ''; }
        }
        const reportHubUrlFor = (targetUrl) => (hubOrigin && targetUrl) ? `${hubOrigin}/report?target=${encodeURIComponent(targetUrl)}` : '';

        // プラグインの公開スナップショット (純データ) を所定スロット用の HTML 片へ。コアが esc して組む
        // (ADR-042: コード非実行・純データのみ・サイト単位の加算スロット)。footerNote だけを受け付け、
        // 文字列値は必ず esc するので、Amazon リンク等の能動的 HTML は構造的に注入できない。
        const pluginFooter = (Array.isArray(opts.publishData) ? opts.publishData : [])
            .map(d => (d && typeof d.footerNote === 'string' && d.footerNote.trim())
                ? `<p class="pub-plugin-note">${PublishArticleGenerator.esc(d.footerNote.trim())}</p>` : '')
            .filter(Boolean)
            .join('');

        const files = [];
        // 本棚トップ→ハブ/top (イシュー#345 A案)。自前公開(github)はハブ索引に載らないため /top へ誘導しない。
        // 記事の頁の「この記事を書いた人」の箱の行2 (イシュー#862) も同じ URL を使うので、記事を組む前に決める。
        let ctaHubTopUrl = '';
        if (target === 'hub' && siteBaseUrl) {
            try { ctaHubTopUrl = `${new URL(siteBaseUrl).origin}/top`; } catch (_) { ctaHubTopUrl = ''; }
        }
        const built = [];
        const errors = [];
        const ogSkipped = [];   // OGP 画像を作れなかった記事 (公開は続行・画像なし)

        for (const article of articles) {
            // publicId は公開の入口 (PublishArticleStore.ensurePublicId) で発番される契約。
            // 未発番のまま渡ってきた記事は URL を確定できないため生成対象から外す (S6・ADR-076)。
            if (!article.publicId) { errors.push(`公開IDが未発番です: ${article.title}`); continue; }
            let resolvedBlocks, body, artLinkOpts = linkOpts;
            const report = (stage) => { if (typeof opts.onProgress === 'function') opts.onProgress({ stage, done: 0, total: 0 }); };
            this._markdownDegradedInBuild = false; // イシュー#153: 安全弁発動(強調記号の一部装飾なし)を記事ごとに検出する
            try {
                // 記事ごとの「付けない」(adTag='none') は、プラン上それが許される時 (exporter が allowAdTagNone を渡す) だけ効かせる (イシュー#230)
                artLinkOpts = (article.adTag === 'none' && opts.allowAdTagNone) ? { tag: '' } : linkOpts;
                resolvedBlocks = await this._resolveBlocks(article, state, libMap, artLinkOpts, opts.onProgress);
                report('rendering'); // Markdown→HTML変換 (イシュー#153: ここが重い変換区間)
                body = await this._renderBlocks(resolvedBlocks, opts.onProgress, opts.onTimerLag);
                report('assembling'); // HTMLシェル組立
            } catch (e) { errors.push(`resolve ${article.title}: ${e.message}`); continue; }

            // 長文メモの読み込みに1件でも失敗 (タイムアウト含む) があった場合の扱い (イシュー#134)。
            // - haltOnReadFailure (実publish, exporter.js): 内容が欠けた記事を外に出さないため、
            //   この記事だけ生成対象から外して公開を中止する (接続を直して再実行してもらう)。
            // - 既定 (プレビュー): 生成は続行する。呼び出し元 (_artPreview) が memoReadFailed を見て
            //   「一部読み込めませんでした」を通知する。公開HTMLの中身には影響させない。
            const memoReadFailed = resolvedBlocks.some(r => {
                if (r.type === 'book') return !!(r.bookData && r.bookData._detailMemoFailed);
                if (r.type === 'shelf') return r.items.some(i => i.bookData && i.bookData._detailMemoFailed);
                return false;
            });
            if (memoReadFailed && opts.haltOnReadFailure) {
                errors.push(`長文メモを読めず、pushを止めました: ${article.title}`);
                continue;
            }

            const bookCount = resolvedBlocks.reduce((n, r) => {
                if (r.type === 'book') return n + (r.bookData ? 1 : 0);
                if (r.type === 'shelf') return n + r.items.filter(i => i.bookData).length;
                return n;
            }, 0);

            // 広告ラベルは「実際に出力された当方のアフィリンク」で判定する (スタイル非依存, ADR-034追補と同方針)
            let pageHasAds = (useGo && artLinkOpts.goBase)
                ? body.includes(`/go/${encodeURIComponent(siteId)}/`)
                : (!!artLinkOpts.tag && body.includes(`tag=${encodeURIComponent(artLinkOpts.tag)}`));
            // イシュー#1022: エディタのキャンバスとプレビュー (opts.adNoticeAs) は、リンクは今のまま (Amazon へ直に) で、
            // 「広告」の1行だけ公開した時と同じ条件で出す。公開の送り先で当方のリンクになる (ハブ=/go・GitHub=自分のタグ) 時に、
            // 記事に Amazon のリンクが1つでもあれば出す (記事ごとの「付けない」が許される時はそれも効かせる)。
            const adAs = opts.adNoticeAs;
            if (!pageHasAds && adAs && typeof adAs === 'object') {
                const off = article.adTag === 'none' && !!adAs.allowAdTagNone;
                const monetizedAs = adAs.target === 'hub' ? !!adAs.siteId : !!ownTag;
                pageHasAds = !off && monetizedAs && body.includes('rel="nofollow sponsored noopener"');
            }

            // OGP 画像は自前生成 (§11.9・ADR-098)。Amazon の表紙は og:image に使わない。
            // 生成は公開 (exporter が opts.ogImage=true) の時だけ。失敗しても公開は止めず画像なし (summary カード) に倒す。
            let ogImage = '';
            let ogRender = null;
            if (opts.ogImage && siteBaseUrl && typeof PublishOgpImage !== 'undefined') {
                try {
                    // 引数は ogpArgs の1か所で組む (一覧の絵と同じ hash になる・#785)。
                    // ogCache (任意・ensure を持つ控え) が渡されたら、入力が同じ時は描かずに控えの PNG を使う。
                    const g = PublishArticleGenerator.ogpArgs(article, ps, opts.ogpOptions, target);
                    let r;
                    if (opts.ogCache && typeof opts.ogCache.ensure === 'function') {
                        const c = await opts.ogCache.ensure(g.article, g.theme, g.opts);
                        r = c && c.ok ? { ok: true, hash: c.hash, bytes: c.bytes, base64: PublishOgpImage._toBase64(c.bytes) } : { ok: false, reason: (c && c.reason) || 'error' };
                    } else {
                        r = await PublishOgpImage.render(g.article, g.theme, g.opts);
                    }
                    if (r.ok) {
                        ogRender = r;
                        ogImage = `${siteBaseUrl}/${article.publicId}/og.png?v=${r.hash}`;
                    } else ogSkipped.push({ title: article.title, reason: r.reason });
                } catch (e) { ogSkipped.push({ title: article.title, reason: 'error' }); }
            }

            const ogDescription = this._ogDescription(article, resolvedBlocks, publisher, { noNameFallback: v2 });
            // 書き手の行 (イシュー#814): 公開が opts.publicProfile を渡した時だけ、題の下に名前 (と画像) → 利用者の頁 (../)。
            // opts.publicByline === false (切り替え bookshelf.flag.pubAvatar が切) なら出さない＝#808 の時と同じ出力。
            const bylineHtml = (!v2 && PPa && opts.publicProfile && opts.publicByline !== false) ? PPa.bylineHtml(publisher, avatarV, PublishArticleGenerator.esc) : '';
            // 末尾の「この記事を書いた人」の箱 (イシュー#862): 書き手の行と同じ条件＋ opts.publicAuthorBox !== false (切り替え bookshelf.flag.pubAuthorBox)。
            // 記事の数はまだ決まらない＝印を置き、記事を組み終えてから built.length に置き換える。
            const authorBoxHtml = (bylineHtml && opts.publicAuthorBox !== false && typeof PPa.authorBoxHtml === 'function')
                ? PPa.authorBoxHtml({ name: publisher, avatarV, bio: PPa.normalize(opts.publicProfile).bio, hubTopUrl: ctaHubTopUrl, hubTopText: PublishArticleGenerator.CTA_TO_HUB_TOP_TEXT, count: AUTHOR_BOX_COUNT_MARK, esc: PublishArticleGenerator.esc })
                : '';
            const articleCanonical = siteBaseUrl ? `${siteBaseUrl}/${article.publicId}/` : '';
            const articleUpdatedAt = article.updatedAt || article.lastBuiltAt || 0;
            const html = this._wrapDoc(article, publisher, body, {
                pageHasAds, siteHasAffiliate, ogImage, bylineHtml, authorBoxHtml, v2,
                ogDescription,
                canonical: articleCanonical,
                noindex: !article.published,
                updatedAt: articleUpdatedAt,
                reportRef, pluginFooter,
                // 記事フッターのCTA(本棚/ハブ/アプリへの導線)は撤去 (イシュー#408「記事全部にリンク不要」)。
                // ctaSiteUrl を渡さないことで、_wrapDoc 側は自動的に CTA 無し(Powered byのみ)になる。
                reportHubUrl: reportHubUrlFor(articleCanonical),
                // 構造化データ (T11・イシュー#335)。siteBaseUrl が無い(canonical未定)場合はurl/image等を省き、必須の最小限のみ出す。
                jsonLd: {
                    '@context': 'https://schema.org',
                    '@type': 'Article',
                    headline: article.title,
                    description: ogDescription || undefined,
                    image: ogImage || undefined,
                    url: articleCanonical || undefined,
                    datePublished: articleUpdatedAt ? new Date(articleUpdatedAt).toISOString() : undefined,
                    dateModified: articleUpdatedAt ? new Date(articleUpdatedAt).toISOString() : undefined,
                    ...(v2 ? {} : { author: { '@type': 'Person', name: publisher } })
                }
            });
            files.push({ path: `${article.publicId}/index.html`, content: html });
            // og.png はバイナリ (base64)。ogUnchanged = 入力が前回公開と同じ (GitHub は blob 書込を省ける。パスは出力集合に残す)
            if (ogRender) files.push({ path: `${article.publicId}/og.png`, content: ogRender.base64, encoding: 'base64', ogHash: ogRender.hash, ogUnchanged: article.ogHash === ogRender.hash });
            // tags/description/coverUrl/publishedAt は共有ハブの索引 (POST /publish の index 同送・ADR-099) 用。GitHub 公開では使わない。
            built.push({ id: article.id, slug: article.slug, publicId: article.publicId, ogHash: ogRender ? ogRender.hash : null, title: article.title, url: `${article.publicId}/`, books: bookCount, updatedAt: article.updatedAt || 0, tags: (article.tags || []).map(t => String(t).trim()).filter(Boolean), description: ogDescription || '', coverUrl: ogImage, publishedAt: (pubAtById && Number(pubAtById[article.id]) > 0 ? Number(pubAtById[article.id]) : (article.lastBuiltAt || 0)), memoReadFailed, markdownDegraded: this._markdownDegradedInBuild });
        }

        // 一覧に並べる記事 (イシュー#896): 記事ごとの公開では opts.indexItems (公開した版の控え published.json から組んだ
        // { publicId, title, updatedAt } の並び) を使う＝今回組まなかった記事も公開した時の題のまま並ぶ。無ければ今回組んだ記事。
        // 今回組んだ記事は、カードの説明・タグ・絵の版をこの回の値にする (イシュー#909 B)。
        const builtByPid = new Map(built.map(b => [b.publicId, b]));
        const indexLinks = Array.isArray(opts.indexItems)
            ? opts.indexItems.map(it => {
                const b = builtByPid.get(it.publicId);
                return b ? { ...it, description: b.description || '', tags: b.tags || [], ogHash: b.ogHash || it.ogHash || null } : it;
            })
            : built;
        // 箱の件数: opts.authorCount (公開中の記事の数) が在ればそれ、無ければこの回に作れた記事の数
        const authorCount = Number.isInteger(opts.authorCount) && opts.authorCount >= 0 ? opts.authorCount : built.length;
        // 記事の頁の「この記事を書いた人」の箱の件数 (イシュー#862): 印を件数に置き換える
        if (built.length) {
            for (const f of files) {
                if (!f.encoding && typeof f.content === 'string' && f.content.includes(AUTHOR_BOX_COUNT_MARK)) f.content = f.content.split(AUTHOR_BOX_COUNT_MARK).join(String(authorCount));
            }
        }
        // 本棚トップ自身の通報 (イシュー#408): 対象URLは siteBaseUrl 自身(末尾スラッシュ付き)。
        const indexReportHubUrl = reportHubUrlFor(siteBaseUrl ? `${siteBaseUrl}/` : '');
        // push の道 (opts.v2・イシュー#966): 送るのは記事の頁と og.png だけ。一覧 index.html・アイコン・profile.json は
        // ハブが組む (#963・名前は D1＝#959) ので出さない。
        if (v2) {
            const leak2 = this._detectLeak(files, state);
            return { files, articles: built, leak: leak2, errors, ownTag, ogSkipped };
        }
        files.push({ path: 'index.html', content: this._indexHtml(publisher, indexLinks, { siteHasAffiliate, siteBaseUrl, reportRef, pluginFooter, ctaHubTopUrl, reportHubUrl: indexReportHubUrl, siteThemeColor: opts.siteThemeColor || '', publicProfile: opts.publicProfile || null, publicAvatarV: avatarV }) });
        // アイコンの実体 (イシュー#814): 渡された時だけサイト直下に1件 (base64・_detectLeak は encoding 付きを見ない)
        if (avatar) files.push({ path: PPa.avatarFile(avatar.v), content: avatar.png, encoding: 'base64' });
        // 書いた人の部品 (イシュー#896): opts.profilePart の時だけ profile.json を1件。ハブが記事の頁を配る時に印の中へ差し込む。
        // 部品は記事の頁と同じ関数・同じ条件で作る (書き手の行が出ない設定なら部品も空)。
        if (opts.profilePart) {
            const part = this.profilePart({ publisher, publicProfile: opts.publicProfile, avatarV, count: authorCount, hubTopUrl: ctaHubTopUrl, byline: opts.publicByline !== false, authorBox: opts.publicAuthorBox !== false });
            if (part) files.push({ path: 'profile.json', content: JSON.stringify(part) });
        }

        const leak = this._detectLeak(files, state);
        return { files, articles: built, leak, errors, ownTag, ogSkipped };
    }
}

if (typeof window !== 'undefined') {
    window.PublishArticleGenerator = PublishArticleGenerator;
    window.ARTICLE_HEADING_LEVEL = ARTICLE_HEADING_LEVEL;
    window.ARTICLE_COLOR_TOKENS = ARTICLE_COLOR_TOKENS;
}
if (typeof globalThis !== 'undefined') {
    globalThis.PublishArticleGenerator = PublishArticleGenerator;
    globalThis.ARTICLE_HEADING_LEVEL = ARTICLE_HEADING_LEVEL;
    globalThis.ARTICLE_COLOR_TOKENS = ARTICLE_COLOR_TOKENS;
    // イシュー#1005: 記事の字の値 (/top との突き合わせの単体が読む)
    globalThis.ARTICLE_TYPE = { sans: ARTICLE_FONT_SANS, serif: ARTICLE_FONT_SERIF, lineHeight: ARTICLE_LINE_HEIGHT, baseCss: ARTICLE_BASE_CSS };
}
