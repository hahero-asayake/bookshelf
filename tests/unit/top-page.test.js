// @vitest-environment node
// /top の検索欄・?q= のタグの部分一致・よく使われているタグ・札の書き手 (イシュー#808 step5・02_設計 F)。
// 経路を通す形: bookshelf-cdn の default export の fetch に /top を投げる。D1 は実 SQLite (community-schema.sql)。
import { describe, it, expect, beforeEach, vi } from 'vitest';
import worker from '../../cf-worker/bookshelf-cdn.js';
import { makeSqliteD1 } from './helpers/sqlite-d1.js';

let env, DB;
const XSS = ['<script>alert(1)</script>', '"><img src=x onerror=alert(1)>', 'javascript:alert(1)', 'data:text/html,<b>x</b>'];

function addSite(id, { uid = 'ualice', user = 'alice', pid, title = `記事${id}`, tags = [], at = 1 } = {}) {
    const publicId = pid || (id + 'xxxxxxxxxx').slice(0, 10);
    const url = `https://bookshelf.asayake.org/${user}/${publicId}/`;
    DB._db.prepare(`INSERT INTO sites (id, uid, url, title, tags, created_at, updated_at, public_id) VALUES (?,?,?,?,?,?,?,?)`)
        .run(id, uid, url, title, tags.join(','), at, at, publicId);
    for (const t of tags) DB._db.prepare(`INSERT INTO site_tags (site_id, tag) VALUES (?,?)`).run(id, t);
}
function addProfile(uid, name, status = 'active', avatar = '') {
    DB._db.prepare(`INSERT INTO profiles (uid, display_name, avatar_v, status, created_at, updated_at) VALUES (?,?,?,?,1,1)`).run(uid, name, avatar, status);
}
const top = async (qs = '') => {
    const res = await worker.fetch(new Request('https://bookshelf.asayake.org/top' + qs), env, { waitUntil() {} });
    return { res, html: await res.text() };
};
const cardTitles = (html) => [...html.matchAll(/<h2><a href="[^"]*">([^<]*)<\/a><\/h2>/g)].map(m => m[1]);
const hrefs = (html) => [...html.matchAll(/href="([^"]*)"/g)].map(m => m[1]);

beforeEach(() => {
    DB = makeSqliteD1();
    env = { DB };
    vi.spyOn(console, 'warn').mockImplementation(() => {});
});

describe('/top の検索欄 (?q=・タグの部分一致)', () => {
    beforeEach(() => {
        addSite('a1', { tags: ['SF', '技術書'], at: 3 });
        addSite('a2', { tags: ['ハードSF'], at: 2 });
        addSite('a3', { tags: ['料理'], at: 1 });
        addSite('a4', { tags: ['100%_本'], at: 4 });
    });

    it('GET の form (スクリプトなし) が出て、?q= でタグ名の部分一致で絞る。1つの記事は1回だけ出る', async () => {
        const { res, html } = await top('?q=SF');
        expect(res.status).toBe(200);
        expect(html).toMatch(/<form class="search" method="get" action="\/top" role="search">/);
        expect(html).toContain('name="q" maxlength="30" value="SF"');
        // 検索は form だけで動く。script は JSON-LD と /top.js (バナー・ログイン #954) だけ
        expect(html).not.toMatch(/<script(?! type="application\/ld\+json"| src="\/top\.js\?v=\d+" defer>)/);
        expect(cardTitles(html)).toEqual(['記事a1', '記事a2']);
        expect(html).toContain('「SF」を含むタグの記事');
        expect(html).toContain('<meta name="robots" content="noindex">');
    });

    it('検索語の % と _ は文字として探す (何にでも当たる印にならない)', async () => {
        expect(cardTitles((await top('?q=%25')).html)).toEqual(['記事a4']);
        expect(cardTitles((await top('?q=_')).html)).toEqual(['記事a4']);
        expect(cardTitles((await top('?q=%25_')).html)).toEqual(['記事a4']);
        expect(cardTitles((await top('?q=S_')).html)).toEqual([]);
        expect(cardTitles((await top('?q=%5C')).html)).toEqual([]);
    });

    it('0件は絞った時の文、全体が空の時は今の文', async () => {
        const { html } = await top('?q=存在しない');
        expect(html).toContain('「存在しない」を含むタグの付いた記事はありません。');
        expect(html).toContain('すべての記事に戻る');
        expect((await top('?tag=無い')).html).toContain('「#無い」の付いた記事はありません。');
        DB._db.exec('DELETE FROM sites; DELETE FROM site_tags;');
        expect((await top('')).html).toContain('まだ公開された記事がありません。');
    });

    it('?tag= と併用した時は tag (完全一致) を取る', async () => {
        const { html } = await top('?tag=料理&q=SF');
        expect(cardTitles(html)).toEqual(['記事a3']);
        expect(html).toContain('value=""');
    });

    it('次へ のリンクに q を引き継ぎ、次の頁が続きになる', async () => {
        for (let i = 0; i < 5; i++) addSite(`b${i}`, { tags: ['SF'], at: 10 + i });
        const first = await top('?q=SF&limit=3');
        expect(cardTitles(first.html)).toEqual(['記事b4', '記事b3', '記事b2']);
        const next = first.html.match(/<a class="next" href="([^"]+)"/)[1].replace(/&amp;/g, '&');
        expect(next).toMatch(/^\/top\?q=SF&cursor=/);
        const second = await top(next.slice(4) + '&limit=3');
        expect(cardTitles(second.html)).toEqual(['記事b1', '記事b0', '記事a1']);
    });

    it('検索語は30字で切る。改行・制御文字は落とす', async () => {
        const { html } = await top('?q=' + encodeURIComponent('S\nF\u0000' + 'あ'.repeat(40)));
        const v = html.match(/name="q" maxlength="30" value="([^"]*)"/)[1];
        expect(Array.from(v)).toHaveLength(30);
        expect(v.startsWith('SFあ')).toBe(true);
    });

    it('よく使われているタグは書いた人の数の順 (1人が大量に付けても上に来ない)', async () => {
        for (let i = 0; i < 6; i++) addSite(`c${i}`, { tags: ['ひとり'], at: 20 + i });
        addSite('d1', { uid: 'ubob', user: 'bob', tags: ['料理'], at: 30 });
        const { html } = await top('');
        const pop = html.match(/<nav class="popular"[^>]*>([\s\S]*?)<\/nav>/)[1];
        const order = [...pop.matchAll(/>#([^<]+)<\/a>/g)].map(m => m[1]);
        expect(order[0]).toBe('料理');
        expect(order.indexOf('料理')).toBeLessThan(order.indexOf('ひとり'));
    });
});

describe('/top の XSS (検索語・タグ・公開名義)', () => {
    it('検索語に <script>・"><img onerror>・javascript:・data: を入れても生のタグが出ない', async () => {
        addSite('a1', { tags: ['SF'] });
        for (const x of XSS) {
            const { html } = await top('?q=' + encodeURIComponent(x));
            expect(html).not.toContain('<script>alert');
            expect(html).not.toContain('<img src=x');
            expect(html).not.toMatch(/value="[^"]*"[^>]*onerror/);
            for (const h of hrefs(html)) expect(h).not.toMatch(/^(javascript|data):/i);
        }
    });

    it('公開名義に XSS の文字・改行を入れても、札の書き手はエスケープされ、href は利用者の頁だけ', async () => {
        addSite('a1', { tags: ['SF'] });
        addProfile('ualice', '<script>alert(1)</script>"><img src=x onerror=alert(1)>\njavascript:alert(1)');
        const { html } = await top('');
        expect(html).not.toContain('<script>alert');
        expect(html).not.toContain('<img src=x');
        expect(html).toContain('&lt;script&gt;');
        const authorHref = html.match(/<p class="author"><a href="([^"]+)"/)[1];
        expect(authorHref).toBe('https://bookshelf.asayake.org/alice/');
    });
});

describe('/top の札の書き手', () => {
    it('名前は profiles の公開名義、無ければ URL の名前。頭文字と色で、uid は出さない', async () => {
        addSite('a1', { tags: ['SF'], at: 2 });
        addSite('b1', { uid: 'ubob', user: 'bob', at: 1 });
        addProfile('ualice', 'アリス');
        const { html } = await top('');
        const names = [...html.matchAll(/<span class="author-name">([^<]*)<\/span>/g)].map(m => m[1]);
        expect(names).toEqual(['アリス', 'bob']);
        expect(html).toMatch(/<span class="av av-c\d" aria-hidden="true">ア<\/span>/);
        expect(html).not.toMatch(/ualice|ubob/);
    });

    it('隠したプロフィールは /top に名前とアイコンが出ない (URL の名前と頭文字になる)', async () => {
        addSite('a1', { tags: ['SF'] });
        addProfile('ualice', '隠された名前', 'hidden', '3fa9c1d2');
        const { html } = await top('');
        expect(html).not.toContain('隠された名前');
        expect(html).not.toContain('avatar-');
        expect(html).toContain('<span class="author-name">alice</span>');
    });

    it('アイコンの版が16進8桁の時だけ画像を出し、形の違う値は使わない', async () => {
        addSite('a1', { tags: ['SF'] });
        addProfile('ualice', 'アリス', 'active', '3fa9c1d2');
        expect((await top('')).html).toContain('src="https://bookshelf.asayake.org/alice/avatar-3fa9c1d2.png"');
        DB._db.exec(`UPDATE profiles SET avatar_v = '../x"><b>'`);
        const { html } = await top('');
        expect(html).not.toContain('avatar-');
        expect(html).not.toContain('<b>');
    });

    it('記事の URL が古い形 (hub の /public/…) の行は書き手を出さない', async () => {
        DB._db.exec(`INSERT INTO sites (id, uid, url, title, created_at, updated_at, public_id) VALUES ('o1','ux','https://hub.asayake.org/public/sx/AbCdEfGhIj/','古い',1,1,'AbCdEfGhIj')`);
        const { html } = await top('');
        expect(cardTitles(html)).toEqual(['古い']);
        expect(html).not.toContain('class="author"');
    });

    it('profiles 表が無い D1 (移行の前) でも落ちず、書き手なしで出る', async () => {
        addSite('a1', { tags: ['SF'] });
        DB._db.exec('DROP TABLE profiles');
        const { res, html } = await top('');
        expect(res.status).toBe(200);
        expect(cardTitles(html)).toEqual(['記事a1']);
        expect(html).toContain('<span class="author-name">alice</span>');
    });

    it('応答のヘッダは今のまま (Content-Type と Cache-Control)。CSP は #913 で自前の script だけ許す形を足した', async () => {
        const { res } = await top('?q=SF');
        expect(res.headers.get('Content-Type')).toBe('text/html; charset=utf-8');
        expect(res.headers.get('Cache-Control')).toBe('public, max-age=30');
        expect(res.headers.get('Content-Security-Policy')).toBe("script-src 'self'; object-src 'none'; base-uri 'none'; form-action 'self'");
    });
});

// イシュー#814 step4: 共通の頭 (P05・cf-worker/hub-chrome.js)・表紙なしの札の面 (P07)・格子と表紙の箱 (P04)
describe('/top の共通の頭と札の形 (#814)', () => {
    it('頭にサービス名 (→ /top) と「記事を書く」(→ アプリ・#913 で「自分の本棚を作る」から替えた) が出る。頭の href は決めた2つだけ・説明の行は出さない', async () => {
        addSite('b1', { tags: ['SF'], at: 2 });
        const { res, html } = await top();
        expect(res.status).toBe(200);
        const head = html.match(/<header class="hub-head">[\s\S]*?<\/header>/);
        expect(head).not.toBeNull();
        expect(hrefs(head[0])).toEqual(['/top', 'https://asayake.org/bookshelf/']);
        expect(head[0]).toContain('>AsayakeBookshelf</a>');
        expect(head[0]).toContain('>記事を書く</a>');
        expect(head[0]).not.toContain('hub-desc');
        // 頭の後に本体の箱 (最大幅) があり、バナー (#913) と見出しはその中
        expect(html).toMatch(/<\/header>\s*<main class="hub-main">\s*<section class="banner"[\s\S]*?<\/section>\s*<h1[ >]/);
        expect(html).toContain('--hub-max: 1040px');
        // 色の名前は入口の形 (#913 案J・白い地・墨・濃い緑) の値
        for (const v of ['--hub-bg: #fff', '--hub-fg: #1c1c1a', '--hub-line: #e4e2dc', '--hub-accent: #0b5c47']) expect(html).toContain(v);
    });

    it('札は1列で字が主・絵は右に小さく (#913 案J)。絵は 1200:630 の箱。表紙なしの札は面を出さない (markup は残す)', async () => {
        addSite('c1', { title: '表紙あり', at: 2 });
        addSite('c2', { title: '表紙なし', at: 1 });
        DB._db.prepare(`UPDATE sites SET cover_url = ? WHERE id = 'c1'`).run('https://bookshelf.asayake.org/alice/c1xxxxxxxx/og.png');
        const { html } = await top();
        expect(html).toContain('.card { display: grid; grid-template-columns: minmax(0, 1fr) 104px;');
        expect(html).toContain('.card .cover-link:has(> .cover-none) { display: none; }');
        expect(html).toContain('aspect-ratio: 1200 / 630');
        expect(html).not.toContain('max-height: 160px');
        expect(html).toContain('<img class="cover" src="https://bookshelf.asayake.org/alice/c1xxxxxxxx/og.png" alt="" loading="lazy" width="1200" height="630">');
        const cards = html.split('<li class="card">').slice(1);
        expect(cards).toHaveLength(2);
        expect(cards[0]).toContain('class="cover"');
        expect(cards[0]).not.toContain('cover-none');
        expect(cards[1]).toContain('<div class="cover-none" aria-hidden="true">表紙なし</div>');
        expect(cardTitles(html)).toEqual(['表紙あり', '表紙なし']);
        // 題と説明は2行で切る
        expect(html).toMatch(/\.card h2 \{[^}]*-webkit-line-clamp: 2/);
        expect(html).toMatch(/\.desc \{[^}]*-webkit-line-clamp: 2/);
    });

    it('記事の題に XSS の文字列があっても頭と札の形は崩れず、頭の href は増えない', async () => {
        XSS.forEach((t, i) => addSite('x' + i, { title: t, at: i + 1 }));
        const { html } = await top();
        const head = html.match(/<header class="hub-head">[\s\S]*?<\/header>/)[0];
        expect(hrefs(head)).toEqual(['/top', 'https://asayake.org/bookshelf/']);
        expect(html).not.toContain('<script>alert(1)</script>');
        expect(html.split('<li class="card">').length - 1).toBe(XSS.length);
    });
});

// 共通の頭をデザイン標準の段に合わせた (#967)。配る HTML の <style> を規則ごとに切り、頭の部品の規則だけを見る
// (検査 project-dashboard-design-check の C6・C7 と同じ段と色の見分け)。
describe('共通の頭の余白・字・色は段と名前だけ (#967)', () => {
    const SPACE = [0, 4, 8, 12, 16, 24, 32, 48];
    const FONT = [12, 14, 16, 18, 20, 24];
    const RAW_COLOR = /#[0-9a-fA-F]{3,8}\b|\brgba?\(|\bhsla?\(/;
    const HEAD = ['.hub-head', '.hub-head-in', '.hub-brand', '.hub-action', '.hub-main', '.add-grp', '.hub-login', '.av-btn', '.hub-menu', '.hub-menu-login', '.hub-login-err'];
    const rulesOf = (html) => {
        const style = [...html.matchAll(/<style[^>]*>([\s\S]*?)<\/style>/g)].map((m) => m[1]).join('\n').replace(/\/\*[\s\S]*?\*\//g, '');
        return style.split('}').map((r) => r.split('{')).filter((p) => p.length >= 2)
            .map((p) => ({ sel: p[p.length - 2].trim(), body: p[p.length - 1] }));
    };
    const headRules = (html) => rulesOf(html).filter((r) => HEAD.some((c) => new RegExp(c.replace('.', '\\.') + '(?![\\w-])').test(r.sel)));
    const pxOf = (body, re) => [...body.matchAll(re)].flatMap((m) => [...m[1].matchAll(/(-?\d+(?:\.\d+)?)px/g)].map((x) => Math.abs(Number(x[1]))));

    for (const [name, path] of [['/top', '/top'], ['/me', '/me']]) {
        it(`${name} の頭の規則の margin・padding・gap は段の中・字は段の中・色は var() だけ`, async () => {
            addSite('h1', { at: 1 });
            const res = await worker.fetch(new Request('https://bookshelf.asayake.org' + path), env, { waitUntil() {} });
            expect(res.status).toBe(200);
            const rules = headRules(await res.text());
            expect(rules.map((r) => r.sel)).toEqual(expect.arrayContaining(['.hub-head-in', '.hub-action', '.hub-main', '.av-btn', '.hub-menu']));
            for (const r of rules) {
                for (const v of pxOf(r.body, /(?:^|[;\s])(?:margin|padding|gap|row-gap|column-gap)(?:-[a-z]+)?\s*:\s*([^;]+)/g)) expect(SPACE, `${r.sel} の余白 ${v}px`).toContain(v);
                for (const v of pxOf(r.body, /(?:^|[;\s])font-size\s*:\s*([^;]+)/g)) expect(FONT, `${r.sel} の字 ${v}px`).toContain(v);
                expect(r.body.replace(/--[\w-]+\s*:[^;]*/g, ''), `${r.sel} の色`).not.toMatch(RAW_COLOR);
            }
            // メニューは頭の高さに付いて行く (頭の高さの直書きをしない)
            expect(rules.find((r) => r.sel === '.hub-menu').body).toMatch(/top:\s*100%/);
        });
    }

    it('/me のタブは下の線に負の margin で重ねない (線は .me-tabs の内側の影)', async () => {
        const res = await worker.fetch(new Request('https://bookshelf.asayake.org/me'), env, { waitUntil() {} });
        const rules = rulesOf(await res.text());
        const tab = rules.find((r) => r.sel === '.me-tab');
        const tabs = rules.find((r) => r.sel === '.me-tabs');
        expect(tab.body).not.toMatch(/margin[^;]*-\d/);
        expect(tabs.body).toMatch(/box-shadow:\s*inset 0 -1px 0 var\(--hub-line\)/);
    });
});

describe('札の絵のリンク (#912)', () => {
    // 札ごとに、絵のリンク (a.cover-link) と題のリンク (h2>a) の href・tabindex の無い a の数を読む
    const cardsOf = (html) => html.split('<li class="card">').slice(1).map((c) => c.split('</li>')[0]);
    const coverLinkOf = (card) => card.match(/<a class="cover-link" href="([^"]*)" tabindex="-1" aria-hidden="true">([\s\S]*?)<\/a>/);
    const titleHrefOf = (card) => card.match(/<h2><a href="([^"]*)">/)[1];
    const focusableLinks = (card) => [...card.matchAll(/<a\b([^>]*)>/g)].filter((m) => !/tabindex=/.test(m[1])).length;

    beforeEach(() => {
        addSite('c1', { title: '絵あり', tags: ['SF', '小説'], at: 2 });
        addSite('c2', { title: '絵なし', tags: [], at: 1 });
        DB._db.prepare(`UPDATE sites SET cover_url = ? WHERE id = 'c1'`).run('https://bookshelf.asayake.org/alice/c1xxxxxxxx/og.png');
    });

    it('絵ありの札も絵なしの札も、絵 (.cover・.cover-none) を題と同じ行き先の a で包み、tabindex=-1・aria-hidden を付ける', async () => {
        const { html } = await top();
        const cards = cardsOf(html);
        expect(cards).toHaveLength(2);
        const [withCover, noCover] = cards.map(coverLinkOf);
        expect(withCover).not.toBeNull();
        expect(noCover).not.toBeNull();
        expect(withCover[1]).toBe(titleHrefOf(cards[0]));
        expect(noCover[1]).toBe(titleHrefOf(cards[1]));
        expect(withCover[1]).toBe('https://bookshelf.asayake.org/alice/c1xxxxxxxx/');
        // 中の絵・面の字は前のまま
        expect(withCover[2]).toBe('<img class="cover" src="https://bookshelf.asayake.org/alice/c1xxxxxxxx/og.png" alt="" loading="lazy" width="1200" height="630">');
        expect(noCover[2]).toBe('<div class="cover-none" aria-hidden="true">表紙なし</div>');
        expect(html).toMatch(/\.card \.cover-link \{[^}]*display: block;[^}]*color: inherit; text-decoration: none; \}/);
    });

    it('札の中で Tab の止まる a は 題1＋書いた人1＋タグの数 のまま (絵のリンクは数えない)', async () => {
        const { html } = await top();
        const cards = cardsOf(html);
        expect(focusableLinks(cards[0])).toBe(1 + 1 + 2);
        expect(focusableLinks(cards[1])).toBe(1 + 1 + 0);
    });

    it('記事の題に XSS の文字列があっても、絵のリンクの href は記事の URL (javascript:・data: で始まらない)', async () => {
        XSS.forEach((t, i) => addSite('x' + i, { title: t, at: 10 + i }));
        const { html } = await top();
        const cards = cardsOf(html);
        expect(cards).toHaveLength(XSS.length + 2);
        for (const card of cards) {
            const m = coverLinkOf(card);
            expect(m).not.toBeNull();
            expect(m[1]).toBe(titleHrefOf(card));
            expect(m[1]).not.toMatch(/^\s*(javascript|data):/i);
            expect(m[1]).toMatch(/^https:\/\/bookshelf\.asayake\.org\//);
        }
    });
});

// イシュー#913 step4: /top を入口の形 (案J) にする。頭の右上は「記事を書く」、絞り込み無しの1ページ目だけにバナー、
// 足元に紹介ページ (/about)。動かす script は /top.js の1本だけ (CSP は自前の script だけ許す)。
// env.TOP_LOOK === 'v1' の時だけ前の形 (top-page-v1.js) を出す。
describe('/top の入口の形 (#913)', () => {
    const banner = (html) => (html.match(/<section class="banner"[\s\S]*?<\/section>/) || [null])[0];
    it('絞り込み無しの1ページ目だけにバナーが出る (?tag・?q・?cursor では出ない)', async () => {
        for (let i = 0; i < 3; i++) addSite('n' + i, { tags: ['SF'], at: i + 1 });
        expect(banner((await top()).html)).not.toBeNull();
        for (const qs of ['?tag=SF', '?q=SF', '?cursor=abc']) expect(banner((await top(qs)).html), qs).toBeNull();
    });

    it('バナーは「案内」の中に3枚のリンク (紹介ページ・書き方・hahero のホームページ)。公式イベントは出さない', async () => {
        const b = banner((await top()).html);
        expect(b).toMatch(/aria-label="案内"/);
        expect(hrefs(b).filter(h => !h.startsWith('#'))).toEqual(['/about', '/about/writing', 'https://asayake.org/']);
        expect(b).not.toContain('イベント');
        // 前後の矢印は script が動く時だけ出す (既定は hidden)・押せる大きさの CSS は 44
        expect(b).toMatch(/<button[^>]*class="banner-prev"[^>]*hidden/);
        expect(b).toMatch(/<button[^>]*class="banner-next"[^>]*hidden/);
    });

    it('頭の右上は「記事を書く」(→ アプリ)。紹介ページは足元にも在る。上のタグの列は無い', async () => {
        addSite('h1', { tags: ['SF'], at: 1 });
        const { html } = await top();
        const head = html.match(/<header class="hub-head">[\s\S]*?<\/header>/)[0];
        expect(hrefs(head)).toEqual(['/top', 'https://asayake.org/bookshelf/']);
        expect(head).toContain('>記事を書く</a>');
        const footer = html.match(/<footer class="site-footer">[\s\S]*?<\/footer>/)[0];
        expect(hrefs(footer)).toContain('/about');
        // よく使われているタグは一覧の下 (上には出さない)
        expect(html.indexOf('<nav class="popular"')).toBeGreaterThan(html.indexOf('<ul class="list">'));
    });

    it('script は JSON-LD と /top.js の1本だけ。CSP は自前の script だけ許す', async () => {
        const { res, html } = await top();
        const scripts = [...html.matchAll(/<script([^>]*)>/g)].map(m => m[1].trim());
        expect(scripts).toEqual(['type="application/ld+json"', 'src="/top.js?v=7" defer']);
        expect(res.headers.get('Content-Security-Policy')).toContain("script-src 'self'");
        const js = await worker.fetch(new Request('https://bookshelf.asayake.org/top.js'), env, { waitUntil() {} });
        expect(js.status).toBe(200);
        expect(js.headers.get('Content-Type')).toBe('application/javascript; charset=utf-8');
        expect(await js.text()).toContain('prefers-reduced-motion');
    });

    it('title・description・JSON-LD は今のまま在る', async () => {
        const { html } = await top();
        expect(html).toMatch(/<title>[^<]+<\/title>/);
        expect(html).toMatch(/<meta name="description" content="[^"]+">/);
        expect(html).toContain('"@type":"CollectionPage"');
    });

    it('TOP_LOOK=v1 の時だけ前の形 (バナー無し・「自分の本棚を作る」・上によく使われているタグ) が出る', async () => {
        addSite('v1', { tags: ['SF'], at: 1 });
        const res = await worker.fetch(new Request('https://bookshelf.asayake.org/top'), { ...env, TOP_LOOK: 'v1' }, { waitUntil() {} });
        const html = await res.text();
        expect(res.status).toBe(200);
        expect(html).not.toContain('class="banner"');
        expect(html).toContain('>自分の本棚を作る</a>');
        expect(html.indexOf('<nav class="popular"')).toBeLessThan(html.indexOf('<ul class="list">'));
        expect(html).not.toContain('<script src=');
    });
});

describe('/top の並び順 (新着・スキが多い順・#954)', () => {
    const like = (siteId, pid, n) => DB._db.prepare(`INSERT INTO stats (target_type, target_id, star_count) VALUES ('article', ?, ?)`).run(`${siteId}/${pid}`, n);
    const sortRow = (html) => (html.match(/<nav class="sort-row" aria-label="並び順">([\s\S]*?)<\/nav>/) || [])[1] || '';
    const current = (html) => (sortRow(html).match(/<a href="[^"]*" aria-current="page">([^<]*)<\/a>/) || [])[1];
    beforeEach(() => {
        addSite('b1', { pid: 'pidAAAAAA1', tags: ['SF'], at: 1 });
        addSite('b2', { pid: 'pidAAAAAA2', tags: ['SF'], at: 2 });
        addSite('b3', { pid: 'pidAAAAAA3', tags: ['料理'], at: 3 });
        addSite('b4', { pid: 'pidAAAAAA4', tags: ['SF'], at: 4 });
        like('sx', 'pidAAAAAA1', 5);
        like('sx', 'pidAAAAAA3', 2);
        like('sx', 'pidAAAAAA2', 2);
    });

    it('sort 無しは今の新着の並びと見出し・「新着」が今の側で、索引から外さない', async () => {
        const { html } = await top();
        expect(cardTitles(html)).toEqual(['記事b4', '記事b3', '記事b2', '記事b1']);
        expect(html).toContain('<h1 id="top-list">新着の記事</h1>');
        expect(current(html)).toBe('新着');
        expect(sortRow(html)).toContain('<a href="/top#top-list" aria-current="page">新着</a><a href="/top?sort=likes#top-list">スキが多い順</a>');
        expect(html).not.toContain('noindex');
        expect(html).toContain('<link rel="canonical" href="https://bookshelf.asayake.org/top">');
    });

    it('?sort=likes はスキの多い順・同じ数は新しい順・スキ0の記事は後ろ。見出しは「スキが多い記事」・noindex・canonical に sort', async () => {
        const { html } = await top('?sort=likes');
        expect(cardTitles(html)).toEqual(['記事b1', '記事b3', '記事b2', '記事b4']);
        expect(html).toContain('<h1 id="top-list">スキが多い記事</h1>');
        expect(current(html)).toBe('スキが多い順');
        expect(html).toContain('<meta name="robots" content="noindex">');
        expect(html).toContain('<link rel="canonical" href="https://bookshelf.asayake.org/top?sort=likes">');
        // カードにスキの数は出さない (決定)＝札の中身は新着の時と同じ
        const card = (h) => h.split('<li class="card">').map(c => c.split('</li>')[0]).find(c => c.includes('>記事b1<'));
        expect(card(html)).toBeTruthy();
        expect(card(html)).toBe(card((await top()).html));
        expect(html).toContain('<input type="hidden" name="sort" value="likes">');
    });

    it('public_id が空の行・形の違う target_id は数に入らない (スキ0扱い)', async () => {
        DB._db.prepare(`INSERT INTO sites (id, uid, url, title, tags, created_at, updated_at, public_id) VALUES ('b5','ubob','https://bookshelf.asayake.org/bob/x/','記事b5','',0,0,'')`).run();
        DB._db.prepare(`INSERT INTO stats (target_type, target_id, star_count) VALUES ('article', 'noslash', 99), ('article', 'sy/', 99), ('site', 'sz/pidAAAAAA4', 99)`).run();
        const { html } = await top('?sort=likes');
        expect(cardTitles(html)).toEqual(['記事b1', '記事b3', '記事b2', '記事b4', '記事b5']);
    });

    it('次へ に sort=likes を足し、2ページ目が続きになる。新着の cursor と取り違えたら1ページ目', async () => {
        const p1 = await top('?sort=likes&limit=2');
        expect(cardTitles(p1.html)).toEqual(['記事b1', '記事b3']);
        const next = hrefs(p1.html).find(h => h.includes('cursor='));
        expect(next).toMatch(/^\/top\?sort=likes&cursor=/);
        const p2 = await top(next.replace('/top', '').replace(/&amp;/g, '&') + '&limit=2');
        expect(cardTitles(p2.html)).toEqual(['記事b2', '記事b4']);
        // 新着の cursor を sort=likes に渡す／likes の cursor を新着に渡す → どちらも1ページ目
        const n1 = await top('?limit=2');
        const newCur = hrefs(n1.html).find(h => h.includes('cursor=')).split('cursor=')[1];
        expect(cardTitles((await top(`?sort=likes&limit=2&cursor=${newCur}`)).html)).toEqual(['記事b1', '記事b3']);
        const likesCur = next.split('cursor=')[1];
        expect(cardTitles((await top(`?limit=2&cursor=${likesCur}`)).html)).toEqual(['記事b4', '記事b3']);
    });

    it('tag・q と併用できる。並び順のリンクは tag/q を保ち cursor を落とす・見出しは今のまま', async () => {
        const t = await top('?tag=SF&sort=likes&cursor=zzz');
        expect(cardTitles(t.html)).toEqual(['記事b1', '記事b2', '記事b4']);
        expect(t.html).toContain('<h1 id="top-list">「#SF」の記事</h1>');
        expect(sortRow(t.html)).toContain('<a href="/top?tag=SF#top-list">新着</a><a href="/top?tag=SF&amp;sort=likes#top-list" aria-current="page">スキが多い順</a>');
        const q = await top('?q=S&sort=likes');
        expect(cardTitles(q.html)).toEqual(['記事b1', '記事b2', '記事b4']);
        expect(sortRow(q.html)).toContain('<a href="/top?q=S#top-list">新着</a>');
        expect(q.html).toContain('<link rel="canonical" href="https://bookshelf.asayake.org/top?q=S&amp;sort=likes">');
    });

    it('?sort= の他の値は新着。バナーは絞り込み無しの1ページ目なら sort=likes でも出る (今の出し方のまま)', async () => {
        const o = await top('?sort=xxx');
        expect(current(o.html)).toBe('新着');
        expect(cardTitles(o.html)).toEqual(['記事b4', '記事b3', '記事b2', '記事b1']);
        expect((await top('?sort=likes')).html).toContain('class="banner"');
    });
});

describe('/top のログインの入口 (#954)', () => {
    const HUB = 'https://hub.asayake.org';
    const withLogin = () => { env.GOOGLE_CLIENT_ID = 'cid.apps'; env.HUB_API_ORIGIN = HUB; };
    const head = (html) => html.match(/<header class="hub-head">[\s\S]*?<\/header>/)[0];

    it('頭は［サービス名］［.add-grp＝ログイン・記事を書く］。ログインは /me へのリンクで data に hub と client id', async () => {
        withLogin();
        const { html } = await top();
        expect(head(html)).toBe('<header class="hub-head"><div class="hub-head-in"><a class="hub-brand" href="/top">AsayakeBookshelf</a>'
            + `<span class="add-grp"><a class="hub-login" id="hub-login" href="/me" aria-label="ログイン" data-hub="${HUB}" data-gid="cid.apps"><span class="hub-login-tx">ログイン</span>`
            + '<svg class="hub-login-ic" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M19 21v-2a4 4 0 0 0-4-4H9a4 4 0 0 0-4 4v2"/><circle cx="12" cy="7" r="4"/></svg></a>'
            + '<a class="hub-action" href="https://asayake.org/bookshelf/">記事を書く</a></span></div></header>');
    });

    it('GOOGLE_CLIENT_ID か HUB_API_ORIGIN が空 (または https のオリジンでない) なら入口を出さず、頭と CSP は今のまま', async () => {
        for (const e of [{}, { GOOGLE_CLIENT_ID: 'cid' }, { HUB_API_ORIGIN: HUB }, { GOOGLE_CLIENT_ID: 'cid', HUB_API_ORIGIN: 'http://hub.asayake.org' }, { GOOGLE_CLIENT_ID: 'cid', HUB_API_ORIGIN: "https://x; script-src *" }]) {
            delete env.GOOGLE_CLIENT_ID; delete env.HUB_API_ORIGIN; Object.assign(env, e);
            const { res, html } = await top();
            expect(head(html)).toBe('<header class="hub-head"><div class="hub-head-in"><a class="hub-brand" href="/top">AsayakeBookshelf</a><a class="hub-action" href="https://asayake.org/bookshelf/">記事を書く</a></div></header>');
            expect(res.headers.get('Content-Security-Policy')).toBe("script-src 'self'; object-src 'none'; base-uri 'none'; form-action 'self'");
        }
    });

    it('CSP は GIS の script・枠と hub への通信だけを足す。/top.js は版つきでいつも読み、ログインの部分を含む', async () => {
        withLogin();
        const { res, html } = await top('?tag=x');
        expect(res.headers.get('Content-Security-Policy')).toBe(`script-src 'self' https://accounts.google.com/gsi/client; frame-src https://accounts.google.com; connect-src 'self' https://accounts.google.com ${HUB}; object-src 'none'; base-uri 'none'; form-action 'self'`);
        expect(html).toContain('<script src="/top.js?v=7" defer></script>');
        expect(html).not.toContain('accounts.google.com/gsi/client');
        const js = await (await worker.fetch(new Request('https://bookshelf.asayake.org/top.js?v=7'), env, { waitUntil() {} })).text();
        expect(js).toContain('bookshelf.hub.bookmarksKey');
        expect(js).toContain("'自分のページ'");
        expect(js).not.toContain("'ブックマークした記事'");   // 頭のメニューの行は #979 で外した (管理画面のタブへ寄せた)
        expect(js).toContain("'ログアウト'");
        // 管理画面の行 (イシュー#962) は /session の pushSplit が true の人だけ・並びは 管理画面→自分のページ→ブックマーク→ログアウト
        expect(js).toContain("var rows = [['管理画面', '/me'], ");   // 記事を書かない人にも出す (#979)
        expect(js).not.toContain("'/bookmarks'");
        const order = ["'管理画面'", "'自分のページ'", "'ログアウト'"].map((t) => js.indexOf(t));
        expect(order.every((v, i) => v > 0 && (i === 0 || v > order[i - 1]))).toBe(true);
        // /usage の読み直し (pushSplit を返さない) では前の値を保つ
        expect(js).toContain('pushSplit: d.pushSplit === undefined ? m.pushSplit === true : d.pushSplit === true');
        expect(js).toContain("displayName: d.displayName === undefined ? (m.displayName || '') : (d.displayName || '')");
        expect(js).not.toContain('.prompt(');
        expect(js).toContain('prefers-reduced-motion');
    });

    it('カードにスキの数は出さない (sort=likes でも)', async () => {
        withLogin();
        addSite('c1', { pid: 'pidCCCCCC1', at: 1 });
        DB._db.prepare(`INSERT INTO stats (target_type, target_id, star_count) VALUES ('article', 'sx/pidCCCCCC1', 7)`).run();
        const { html } = await top('?sort=likes');
        const list = html.match(/<ul class="list">[\s\S]*?<\/ul>/)[0];
        expect(list).not.toMatch(/7|スキ/);
    });
});

describe('頭の差し込み (lead) を渡さない呼び手は今のまま (#954)', () => {
    it('hubHeaderHtml の出力が前と同じ字', async () => {
        const { hubHeaderHtml } = await import('../../cf-worker/hub-chrome.js');
        expect(hubHeaderHtml({ action: { label: '記事の一覧へ', href: '/top' } }))
            .toBe('<header class="hub-head"><div class="hub-head-in"><a class="hub-brand" href="/top">AsayakeBookshelf</a><a class="hub-action" href="/top">記事の一覧へ</a></div></header>');
        expect(hubHeaderHtml({ action: { label: 'a', href: '/x' }, description: '説明' }))
            .toBe('<header class="hub-head"><div class="hub-head-in"><a class="hub-brand" href="/top">AsayakeBookshelf</a><a class="hub-action" href="/x">a</a></div><p class="hub-desc">説明</p></header>');
        expect(hubHeaderHtml()).toBe('<header class="hub-head"><div class="hub-head-in"><a class="hub-brand" href="/top">AsayakeBookshelf</a></div></header>');
    });

    it('/about・/about/writing・/like・/report の頭にも /top と同じログインの入口 (#1005・/bookmarks は #979 で無くした)', async () => {
        env.GOOGLE_CLIENT_ID = 'cid'; env.HUB_API_ORIGIN = 'https://hub.asayake.org';
        for (const p of ['/about', '/about/writing', '/like?a=alice/AAAAAAAAA1', '/report']) {
            const res = await worker.fetch(new Request('https://bookshelf.asayake.org' + p), env, { waitUntil() {} });
            const html = await res.text();
            const h = html.match(/<header class="hub-head">[\s\S]*?<\/header>/);
            expect(h, p).not.toBe(null);
            expect(h[0], p).toContain('<span class="add-grp"><a class="hub-login" id="hub-login" href="/me"');
            expect(html, p).toContain('.add-grp > .hub-login');   // HUB_LOGIN_CSS
            expect(res.headers.get('Content-Security-Policy'), p).toContain('https://accounts.google.com/gsi/client');
        }
        // /about・/about/writing は /top.js で頭を動かす (CSP は /top と同じ)
        for (const p of ['/about', '/about/writing']) {
            const res = await worker.fetch(new Request('https://bookshelf.asayake.org' + p), env, { waitUntil() {} });
            expect(await res.text(), p).toMatch(/<script src="\/top\.js\?v=\d+" defer><\/script>/);
            const { topCsp } = await import('../../cf-worker/top-page.js');
            expect(res.headers.get('Content-Security-Policy'), p).toBe(topCsp(env));
        }
    });

    it('ログインの設定が無い時の /about・/about/writing は頭に入口も /top.js も無い', async () => {
        delete env.GOOGLE_CLIENT_ID; delete env.HUB_API_ORIGIN;
        for (const p of ['/about', '/about/writing']) {
            const html = await (await worker.fetch(new Request('https://bookshelf.asayake.org' + p), env, { waitUntil() {} })).text();
            expect(html, p).not.toContain('hub-login');
            expect(html, p).not.toContain('/top.js');
        }
    });
});
