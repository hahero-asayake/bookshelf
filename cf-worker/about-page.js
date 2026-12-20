// 紹介ページ /about (イシュー#913): アプリ AsayakeBookshelf とこのサイト (公開ハブ) の紹介。
// D1 も KV も読まない (毎回同じ頁)。クエリは描かない (?x= を付けても出力は同じ)。
// 頭と色は hub-chrome.js の入口の形 (HUB_ENTRY_CSS・/top と同じ・#913 案J)。共有の絵 (og:image) は top-page.js の OG_IMAGE_URL を読む (値を2か所に書かない)。
// スクリプトは JSON-LD と、頭のログインの入口がある時だけ /top.js (/top と同じ頭の部品・イシュー#1005)。CSP は /top と同じ topCsp。
import { HUB_ENTRY_CSS, HUB_ACTION_WRITE, HUB_BRAND, hubHeaderHtml } from './hub-chrome.js';
import { OG_IMAGE_URL, HUB_LOGIN_CSS, TOP_SCRIPT_VERSION, hubLoginConf, hubLoginLead, topCsp } from './top-page.js';
import { OPERATOR_EMAIL } from './suspended-page.js';

// ---- 文言 (仮の文言・#344 で決まったら差し替える。ADR-128・ADR-141 と同じ作法) ----
// 文言はここの定数だけにまとめる。変える時はここを直して出す (管理画面での編集はしない・#913 step2 の決定)。
const APP_URL = 'https://asayake.org/bookshelf/';
const ASSETS = 'https://asayake.org/bookshelf/assets/';
const LEGAL = 'https://asayake.org/bookshelf/legal/';
const ABOUT_TITLE = 'このサイトについて';
const ABOUT_DESCRIPTION = '読んだ本について書いた記事を公開するサイトです。記事は、アプリ AsayakeBookshelf で Kindle の蔵書とメモから書きます。';
const ABOUT_LEAD = 'bookshelf.asayake.org は、読んだ本について書いた記事を公開するサイトです。記事は、アプリ AsayakeBookshelf で書きます。';
const ABOUT_SECTIONS = Object.freeze({
    read: {
        title: '読む',
        text: '記事は誰でも読めます。登録は要りません。新着の一覧と、タグから探せます。',
        button: '新着の記事を読む'
    },
    write: {
        title: '書く',
        text: ['記事は、アプリ AsayakeBookshelf で書きます。', 'アプリでできることは次の4つです。'],
        items: [
            'Kindle の蔵書の一覧を取り込む',
            '本を本棚に分けて、順番を並べ替える',
            '本ごとに、メモと星の評価を付ける',
            '本棚と本を並べた記事を書いて、このサイトに公開する'
        ],
        note: 'アプリはブラウザで動きます。インストールは要りません。'
    },
    start: {
        title: '始め方',
        steps: [
            'アプリを開いて、データの保存先を選ぶ',
            'Kindle の蔵書を取り込む',
            '記事を書いて、公開する'
        ],
        button: 'アプリを開く'
    },
    relation: {
        title: 'このサイトとアプリの関係',
        text: '書く所がアプリで、読む所がこのサイトです。',
        flow: [
            ['アプリで書く', 'asayake.org/bookshelf'],
            ['公開する', '記事ごとに選ぶ'],
            ['このサイトに載る', 'bookshelf.asayake.org'],
            ['誰でも読める', '新着・タグ・検索から']
        ]
    }
});
// 画面写し (assets/ の物・幅と高さは実物の値)
const SHOTS = Object.freeze({
    pc: { src: `${ASSETS}screenshot-pc-home.png`, width: 1440, height: 900, alt: '左に本棚の一覧、中央に本の表紙が並ぶアプリのホームの画面' },
    mobile: { src: `${ASSETS}screenshot-mobile.png`, width: 390, height: 844, alt: 'スマホで開いたアプリの画面' },
    article: { src: `${ASSETS}screenshot-published-article.png`, width: 812, height: 257, alt: 'このサイトに公開した記事の例' }
});
const FOOTER_LINKS = Object.freeze([
    ['利用規約', `${LEGAL}terms.html`],
    ['プライバシーポリシー', `${LEGAL}privacy.html`]
]);

function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
const img = (s, cls) => `<img class="${cls}" src="${esc(s.src)}" width="${s.width}" height="${s.height}" alt="${esc(s.alt)}" loading="lazy">`;

const CSS = `${HUB_ENTRY_CSS}
  * { box-sizing: border-box; }
  body { margin: 0; font-family: system-ui, -apple-system, "Hiragino Sans", sans-serif; background: var(--hub-bg); color: var(--hub-fg); font-size: 16px; line-height: 1.7; }
  .about { max-width: 720px; }
  h1 { font-family: var(--hub-serif); font-size: 24px; line-height: 1.5; margin: 8px 0 12px; }
  .lead { margin: 0 0 24px; }
  .sec { padding: 24px 0; border-top: 1px solid var(--hub-line); }
  .sec h2 { font-family: var(--hub-serif); font-size: 18px; margin: 0 0 8px; }
  .sec p { margin: 0 0 12px; }
  .sec ul, .sec ol { margin: 0 0 16px; padding-left: 24px; }
  .sec li { margin: 0 0 4px; }
  .shot { display: block; max-width: 100%; height: auto; border: 1px solid var(--hub-line); border-radius: 8px; background: var(--hub-surface); margin: 0 0 16px; }
  .shot.mobile { max-width: 240px; }
  .btn { display: inline-flex; align-items: center; min-height: 44px; padding: 0 20px; border-radius: 22px; background: var(--hub-fg); color: #fff; font-size: 14px; font-weight: 600; text-decoration: none; }
  .flow { list-style: none; padding: 0; margin: 0; display: flex; flex-direction: column; gap: 8px; }
  .sec .flow { padding: 0; }
  .flow li { margin: 0; padding: 12px; background: var(--hub-soft); border: 1px solid var(--hub-line); border-radius: 8px; }
  .flow b { display: block; font-size: 15px; }
  .flow span { display: block; font-size: 13px; color: var(--hub-sub); }
  .site-footer { margin-top: 48px; padding-top: 8px; border-top: 1px solid var(--hub-line); font-size: 14px; color: var(--hub-sub); display: flex; flex-wrap: wrap; gap: 0 24px; }
  .site-footer a { color: var(--hub-sub); min-height: 44px; display: inline-flex; align-items: center; text-decoration: none; }
  .sec a:not(.btn) { color: var(--hub-accent); }
  @media (min-width: 900px) {
    h1 { font-size: 28px; }
    .flow { flex-direction: row; }
    .flow li { flex: 1 1 0; }
  }`;

// 毎回同じ頁を返す。url は origin (canonical) を決めるためだけに読み、クエリは見ない。
export function renderAboutPage(url, env = {}) {
    const lead = hubLoginLead(hubLoginConf(env));
    const canonical = `${url.origin}/about`;
    const title = `${ABOUT_TITLE} | ${HUB_BRAND}`;
    const S = ABOUT_SECTIONS;
    const jsonLd = {
        '@context': 'https://schema.org',
        '@type': 'AboutPage',
        name: ABOUT_TITLE,
        description: ABOUT_DESCRIPTION,
        url: canonical
    };
    const html = `<!doctype html>
<html lang="ja">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)}</title>
<meta name="description" content="${esc(ABOUT_DESCRIPTION)}">
<link rel="canonical" href="${esc(canonical)}">
<meta property="og:title" content="${esc(title)}">
<meta property="og:description" content="${esc(ABOUT_DESCRIPTION)}">
<meta property="og:type" content="website">
<meta property="og:site_name" content="${HUB_BRAND}">
<meta property="og:url" content="${esc(canonical)}">
<meta property="og:image" content="${OG_IMAGE_URL}">
<meta property="og:image:width" content="1200">
<meta property="og:image:height" content="630">
<meta property="og:image:alt" content="${HUB_BRAND}">
<meta name="twitter:card" content="summary_large_image">
<meta name="twitter:title" content="${esc(title)}">
<meta name="twitter:description" content="${esc(ABOUT_DESCRIPTION)}">
<meta name="twitter:image" content="${OG_IMAGE_URL}">
<script type="application/ld+json">${JSON.stringify(jsonLd).replace(/</g, '\\u003c')}</script>
<style>
${CSS}
${lead ? HUB_LOGIN_CSS : ''}</style>
${lead ? `<script src="/top.js?v=${TOP_SCRIPT_VERSION}" defer></script>` : ''}
</head>
<body>
${hubHeaderHtml({ action: HUB_ACTION_WRITE, lead })}
<main class="hub-main"><div class="about">
<h1>${esc(ABOUT_TITLE)}</h1>
<p class="lead">${esc(ABOUT_LEAD)}</p>

<section class="sec">
<h2>${esc(S.read.title)}</h2>
<p>${esc(S.read.text)}</p>
${img(SHOTS.article, 'shot')}
<a class="btn" href="/top">${esc(S.read.button)}</a>
</section>

<section class="sec">
<h2>${esc(S.write.title)}</h2>
${S.write.text.map((t) => `<p>${esc(t)}</p>`).join('')}
<ul>${S.write.items.map((t) => `<li>${esc(t)}</li>`).join('')}</ul>
${img(SHOTS.pc, 'shot')}
<p>${esc(S.write.note)}</p>
${img(SHOTS.mobile, 'shot mobile')}
</section>

<section class="sec">
<h2>${esc(S.start.title)}</h2>
<ol>${S.start.steps.map((t) => `<li>${esc(t)}</li>`).join('')}</ol>
<a class="btn" href="${APP_URL}">${esc(S.start.button)}</a>
</section>

<section class="sec">
<h2>${esc(S.relation.title)}</h2>
<p>${esc(S.relation.text)}</p>
<ol class="flow">${S.relation.flow.map(([b, s]) => `<li><b>${esc(b)}</b><span>${esc(s)}</span></li>`).join('')}</ol>
</section>
</div>
<footer class="site-footer">${FOOTER_LINKS.map(([t, h]) => `<a href="${esc(h)}">${esc(t)}</a>`).join('')}<span>お問い合わせ: <a href="mailto:${OPERATOR_EMAIL}">${OPERATOR_EMAIL}</a></span></footer>
</main>
</body>
</html>`;
    return new Response(html, {
        headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'public, max-age=30', 'Content-Security-Policy': topCsp(env) }
    });
}

// 記事の書き方 /about/writing (イシュー#913 で枠と道・中身は #924・ハヘロ決裁 2026-12-21「924はい」)。sitemap に載せる (seo.js)。
// 文の出どころはアプリの今の動き (#924 で文ごとに出典を確かめた)。「」で引くアプリの字は WRITING_APP_WORDS に並べ、
// tests/unit/about-writing-924.test.js が index.html・js/ に同じ字が在るか・タグの上限が TAG_LIMITS と同じかを見る
// (アプリの字や上限を変えてそのテストが赤になったら、ここの文を直す)。画像は架空の見本の蔵書で撮った画面 (assets/writing-*.png)。
// 「コツ」の節はまだ無い (ハヘロの答えが来たら足す)。
const WRITING_TITLE = '記事の書き方';
const WRITING_DESCRIPTION = '記事に入れられる物、書き始める場所、題・書き出し・タグ、公開と公開の取り消しの手順を載せています。';
const WRITING_LEAD = 'アプリ AsayakeBookshelf で記事を書いて、このサイトに公開するまでの手順です。';
const WRITING_SECTIONS = Object.freeze([
    {
        title: '記事に入れられる物',
        blocks: [
            { p: [
                '記事は、ブロックを上から並べて作ります。',
                'ブロックは3種類あります。'
            ] },
            { ul: [
                ['文章：見出しと本文を書きます。', 'Markdown で書けます。'],
                ['本棚：複数冊を並べて紹介します。'],
                ['本：1冊を大きく紹介します。']
            ] },
            { p: [
                'ブロックを足す時は、ブロックの間にある「ここに追加」を押します。'
            ] },
            { img: 'add-sheet' },
            { p: [
                '本のブロックでは、その本の「短文メモ」「評価」「長文メモ」を記事に出すかどうかを選べます。',
                '本棚のブロックでは、本ごとに「短文メモ」「評価」を選べます。'
            ] }
        ]
    },
    {
        title: '書き始める場所',
        blocks: [
            { p: [
                '書き始める場所は3つあります。'
            ] },
            { ul: [
                ['本の詳細の「この本で記事を書く」：その本のブロックが1つ入った記事ができます。', '作った直後は、「短文メモ」「評価」「長文メモ」を出さない設定になっています。'],
                ['本棚の画面の右上にある鉛筆のボタン：その本棚の本を全部並べた、本棚のブロックが1つ入った記事ができます。', '題には本棚の名前が入ります。', '「すべての本」の画面には、このボタンは出ません。'],
                ['左のメニューの「公開」で出る記事一覧の「新規作成」：何も入っていない記事ができます。', '画面の幅が狭い時は、字が「新規」になります。']
            ] },
            { img: 'shelf' }
        ]
    },
    {
        title: '題・書き出し・タグ',
        blocks: [
            { p: [
                'このサイトの新着の一覧には、記事ごとに絵・題・書き出し・タグが出ます。'
            ] },
            { ul: [
                ['題：記事を書く画面の一番上の欄に書きます。', '本の詳細や本棚から書き始めた時は、本や本棚の名前が先に入っています。'],
                ['書き出し：説明を書く欄はありません。', '最初の文章のブロックの頭から約120字が、一覧の説明になります。', '文章のブロックが無い記事では、タグが説明になります。'],
                ['タグ：5個まで付けられます。', '1個は10字まで、合計は30字までです。', '半角の字は0.5字と数えます。']
            ] },
            { p: [
                'タグは、記事を書く画面の「タグを付ける」の行か、公開の画面の「タグを編集」から付けます。',
                'タグの画面には、今の合計の字数と個数が出ます。',
                '1個が10字を超えると、欄は10字で止まります。'
            ] },
            { img: 'tag' }
        ]
    },
    {
        title: '公開と、公開の取り消し',
        blocks: [
            { ol: [
                ['記事を書く画面で、スマホは下の「公開」、PC は上の「公開する」を押します。', '公開の画面が出ます。'],
                ['「公開前チェック」を見ます。', 'タイトル・公開名義・本は必須です。', '書影とタグは推奨です。'],
                ['「公開する」を押します。', '公開が終わると記事の URL が出て、「コピー」で写せます。']
            ] },
            { img: 'publish' },
            { p: [
                '公開名義が空のままでは公開できません。',
                '公開の設定で入れます。'
            ] },
            { p: [
                '公開した記事を直した時は、公開の画面の「更新する」を押します。',
                '押すまで、公開中の記事は前のままです。'
            ] },
            { p: [
                '公開をやめる時は、「⋯」から「公開を取り消す」を選びます。',
                '「⋯」は、記事一覧の記事ごとと、記事を書く画面にあります。'
            ] },
            { p: [
                '記事はこのサイトから消えますが、アプリには残ります。',
                'ほかの公開中の記事はそのままです。'
            ] },
            { p: [
                '「削除」を選ぶと、記事そのものがアプリから消えます。'
            ] },
            { p: [
                '公開先を GitHub にした記事は、このサイトの新着の一覧とタグの検索には載りません。'
            ] }
        ]
    }
]);
const WRITING_SHOTS = Object.freeze({
    'add-sheet': { src: `${ASSETS}writing-add-sheet.png`, width: 780, height: 1688, alt: '「ブロックを追加」の画面。文章・本棚・本の3つが並ぶ' },
    shelf: { src: `${ASSETS}writing-shelf.png`, width: 780, height: 1688, alt: '本棚「SF」の画面。右上に鉛筆のボタンがある' },
    tag: { src: `${ASSETS}writing-tag.png`, width: 780, height: 1688, alt: 'タグの画面。上に合計の字数と個数、下にタグを入れる欄がある' },
    publish: { src: `${ASSETS}writing-publish.png`, width: 780, height: 1029, alt: '公開の画面の上の部分。公開前チェックの5行、公開先、タグが並ぶ' }
});
// 本文が「」で引くアプリの字 (画面の字の検査に使う一覧)。
export const WRITING_APP_WORDS = Object.freeze([
    'ここに追加', '短文メモ', '評価', '長文メモ', 'この本で記事を書く', 'すべての本', '公開', '新規作成', '新規',
    'タグを付ける', 'タグを編集', '公開する', '公開前チェック', 'コピー', '更新する', '⋯', '公開を取り消す', '削除'
]);
const writingBlock = (b) => {
    if (b.p) return `<p>${b.p.map(esc).join('')}</p>`;
    // 箇条の1行は文の配列 (1文ずつ持つ＝lint:copy の long を文の単位で数える)
    if (b.ul) return `<ul>${b.ul.map((t) => `<li>${t.map(esc).join('')}</li>`).join('')}</ul>`;
    if (b.ol) return `<ol>${b.ol.map((t) => `<li>${t.map(esc).join('')}</li>`).join('')}</ol>`;
    return img(WRITING_SHOTS[b.img], 'shot mobile');
};

// 毎回同じ頁を返す。url は origin (canonical) を決めるためだけに読み、クエリは見ない。
export function renderWritingPage(url, env = {}) {
    const lead = hubLoginLead(hubLoginConf(env));
    const canonical = `${url.origin}/about/writing`;
    const title = `${WRITING_TITLE} | ${HUB_BRAND}`;
    const jsonLd = {
        '@context': 'https://schema.org',
        '@type': 'WebPage',
        name: WRITING_TITLE,
        description: WRITING_DESCRIPTION,
        url: canonical
    };
    const html = `<!doctype html>
<html lang="ja">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)}</title>
<meta name="description" content="${esc(WRITING_DESCRIPTION)}">
<link rel="canonical" href="${esc(canonical)}">
<meta property="og:title" content="${esc(title)}">
<meta property="og:description" content="${esc(WRITING_DESCRIPTION)}">
<meta property="og:type" content="website">
<meta property="og:site_name" content="${HUB_BRAND}">
<meta property="og:url" content="${esc(canonical)}">
<meta property="og:image" content="${OG_IMAGE_URL}">
<meta property="og:image:width" content="1200">
<meta property="og:image:height" content="630">
<meta property="og:image:alt" content="${HUB_BRAND}">
<meta name="twitter:card" content="summary_large_image">
<meta name="twitter:title" content="${esc(title)}">
<meta name="twitter:description" content="${esc(WRITING_DESCRIPTION)}">
<meta name="twitter:image" content="${OG_IMAGE_URL}">
<script type="application/ld+json">${JSON.stringify(jsonLd).replace(/</g, '\\u003c')}</script>
<style>
${CSS}
${lead ? HUB_LOGIN_CSS : ''}</style>
${lead ? `<script src="/top.js?v=${TOP_SCRIPT_VERSION}" defer></script>` : ''}
</head>
<body>
${hubHeaderHtml({ action: HUB_ACTION_WRITE, lead })}
<main class="hub-main"><div class="about">
<h1>${esc(WRITING_TITLE)}</h1>
<p class="lead">${esc(WRITING_LEAD)}</p>
${WRITING_SECTIONS.map((s) => `
<section class="sec">
<h2>${esc(s.title)}</h2>
${s.blocks.map(writingBlock).join('\n')}
</section>`).join('\n')}

<section class="sec">
<a class="btn" href="${APP_URL}">${esc(ABOUT_SECTIONS.start.button)}</a>
</section>
</div>
<footer class="site-footer">${FOOTER_LINKS.map(([t, h]) => `<a href="${esc(h)}">${esc(t)}</a>`).join('')}<span>お問い合わせ: <a href="mailto:${OPERATOR_EMAIL}">${OPERATOR_EMAIL}</a></span></footer>
</main>
</body>
</html>`;
    return new Response(html, {
        headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'public, max-age=30', 'Content-Security-Policy': topCsp(env) }
    });
}
