// @vitest-environment node
// 利用者のページをハブが組む (イシュー#963 step2)。D1 は実 SQLite (community-schema.sql)、R2・KV は
// hub-push-split-958-publish.test.js と同じ形の模擬 (list・get・head)。buildUserPageData → renderUserPage の経路を通す。
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { buildUserPageData, renderUserPage, USER_PAGE_R2_FALLBACK_MAX, jstDateText } from '../../cf-worker/user-page.js';
import { reportTargetInfo } from '../../cf-worker/report-page.js';
import { makeSqliteD1 } from './helpers/sqlite-d1.js';

function makeR2() {
    const store = new Map();
    return {
        store,
        async get(k) { const o = store.get(k); return o ? { text: async () => o } : null; },
        async head(k) { return store.has(k) ? { size: store.get(k).length } : null; },
        async put(k, body) { store.set(k, body); },
        async list({ prefix = '' } = {}) { return { objects: [...store.keys()].filter((k) => k.startsWith(prefix)).map((key) => ({ key })), truncated: false }; }
    };
}

const SITE = 'site-alice';
const UID = 'ualice';
let env, DB, R2;
const pid = (n) => (`p${n}` + 'xxxxxxxxxx').slice(0, 10);
function publish(id, html = '<!doctype html><title>t</title>') { R2.store.set(`sites/${SITE}/${id}/index.html`, html); }
function addRow(id, { title = `記事${id}`, desc = '', tags = '', cover = '', pub = 1, mod = 1 } = {}) {
    DB._db.prepare(`INSERT INTO sites (id, uid, url, title, description, cover_url, tags, created_at, updated_at, public_id, published_at, modified_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`)
        .run('row-' + id, UID, `https://bookshelf.asayake.org/alice/${id}/`, title, desc, cover, tags, 1, 1, id, pub, mod);
}
function addProfile({ name = 'アリス', avatar = '', status = 'active', bio = '', links = '[]', textsAt = 5 } = {}) {
    DB._db.prepare(`INSERT INTO profiles (uid, display_name, avatar_v, status, bio, links, texts_at, created_at, updated_at) VALUES (?,?,?,?,?,?,?,1,1)`)
        .run(UID, name, avatar, status, bio, links, textsAt);
}
const page = async () => {
    const data = await buildUserPageData(env, { uid: UID, siteId: SITE, username: 'alice' });
    return { data, html: data && renderUserPage({ username: 'alice', origin: 'https://bookshelf.asayake.org', ...data }) };
};
const cardTitles = (html) => [...html.matchAll(/<h2><a href="[^"]*">([^<]*)<\/a><\/h2>/g)].map((m) => m[1]);

beforeEach(() => {
    DB = makeSqliteD1();
    R2 = makeR2();
    env = { DB, BUCKET: R2 };
    vi.spyOn(console, 'warn').mockImplementation(() => {});
});

describe('門 (#959 と同じ: profiles の行が在り texts_at > 0)', () => {
    it('行が無い・texts_at=0 は null (今の道)', async () => {
        publish(pid(1)); addRow(pid(1));
        expect((await page()).data).toBeNull();
        addProfile({ textsAt: 0 });
        expect((await page()).data).toBeNull();
    });
    it('記事0本は null でなく articles: [] (0本の扱いは配信側)', async () => {
        addProfile();
        const { data } = await page();
        expect(data.articles).toEqual([]);
        expect(data.profile.name).toBe('アリス');
    });
});

describe('門を通さない形 noTexts (一覧の無い人のトップ・#973)', () => {
    const LINKS = '[{"kind":"x","url":"https://x.com/alice"}]';
    const pageNT = async () => {
        const data = await buildUserPageData(env, { uid: UID, siteId: SITE, username: 'alice', noTexts: true });
        return { data, html: data && renderUserPage({ username: 'alice', origin: 'https://bookshelf.asayake.org', ...data }) };
    };
    it('行が無い → 名前は空 (描くと URL の名前)・自己紹介とリンクは無い・記事0本', async () => {
        const { data, html } = await pageNT();
        expect(data.profile).toEqual({ name: '', avatarV: '', hidden: false, bio: '', links: [], updatedAt: 0 });
        expect(data.articles).toEqual([]);
        expect(html).toContain('<h1 class="up-name">alice</h1>');
        expect(html).not.toContain('name="author"'); // 名前が空なら meta author は出さない (#973 step5)
    });
    it('texts_at=0 の行 → 名前とアイコンだけ・自己紹介とリンクは出さない (門の意味は変えない)', async () => {
        addProfile({ avatar: '0123abcd', bio: 'こんにちは', links: LINKS, textsAt: 0 });
        const { data, html } = await pageNT();
        expect(data.profile.name).toBe('アリス');
        expect(data.profile.avatarV).toBe('0123abcd');
        expect(data.profile.bio).toBe('');
        expect(data.profile.links).toEqual([]);
        expect(html).not.toContain('こんにちは');
        expect(html).not.toContain('x.com/alice');
    });
    it('texts_at>0 の行 → 門を通る時と同じ (自己紹介・リンクも出す)', async () => {
        addProfile({ bio: 'こんにちは', links: LINKS, textsAt: 5 });
        const a = (await pageNT()).data;
        const b = (await page()).data;
        expect(a).toEqual(b);
        expect(a.profile.links.length).toBe(1);
        expect(a.profile.bio).toBe('こんにちは');
    });
    it('公開中の記事は数える (0本と決め打ちしない)', async () => {
        publish(pid(1)); addRow(pid(1));
        const { data } = await pageNT();
        expect(data.articles.map((a) => a.public_id)).toEqual([pid(1)]);
    });
});

describe('記事は R2 の判定・札の中身は D1 の行', () => {
    it('sites/ に無い記事は D1 に行が在っても出さない・並びは published_at → modified_at の新しい順・日付は日本の日', async () => {
        addProfile();
        // 2026-12-14 00:30 JST = 2026-12-13 15:30 UTC
        const dec14 = Date.UTC(2026, 11, 13, 15, 30);
        addRow(pid(1), { title: '古い', pub: 1000, mod: 1000 });
        addRow(pid(2), { title: '新しい', pub: dec14, mod: dec14 });
        addRow(pid(3), { title: '同じ日・後で直した', pub: 1000, mod: 5000 });
        addRow(pid(4), { title: '公開していない', pub: dec14 + 1 });
        publish(pid(1)); publish(pid(2)); publish(pid(3));
        R2.store.set(`sites/${SITE}/${pid(4)}/og.png`, 'x');   // og.png だけ残った物は公開中でない
        const { html } = await page();
        expect(cardTitles(html)).toEqual(['新しい', '同じ日・後で直した', '古い']);
        expect(html).toContain('<p class="date">2026年12月14日</p>');
        expect(html).toContain('<h2 class="up-count">記事 3本</h2>');
        expect(html).not.toContain('class="author"');
        expect(jstDateText(0)).toBe('');
    });
    it('絵: 自分の記事の og.png の URL はそのまま、他の形は ./<publicId>/og.png、無ければ絵なし。タグは /top?tag= へ', async () => {
        addProfile();
        const own = `https://bookshelf.asayake.org/alice/${pid(1)}/og.png?v=3`;
        addRow(pid(1), { cover: own, tags: 'SF,技術書', pub: 3 });
        addRow(pid(2), { cover: 'https://evil.example/x.png', pub: 2 });
        addRow(pid(3), { pub: 1 });
        [1, 2, 3].forEach((n) => publish(pid(n)));
        const { html } = await page();
        expect(html).toContain(`src="${own}"`);
        expect(html).toContain(`src="./${pid(2)}/og.png"`);
        expect(html).not.toContain('evil.example');
        expect(html).toContain('<a class="tag" href="/top?tag=SF">#SF</a>');
        expect(html).toContain(`<h2><a href="./${pid(1)}/">`);
    });
    it('D1 に行の無い記事は R2 の記事 HTML から読む (og:title → title・description・article:tag・published_time)・1回に20本まで', async () => {
        addProfile();
        publish(pid(1), `<html><head><title>題の title</title><meta property="og:title" content="R2 の題 &amp; 続き"><meta name="description" content="R2 の説明"><meta property="article:tag" content="哲学"><meta property="article:tag" content="SF"><meta property="article:published_time" content="2026-12-01T00:00:00Z"></head></html>`);
        publish(pid(2), '<html><head><title>title だけ</title></head></html>');
        const { html } = await page();
        expect(cardTitles(html)).toEqual(['R2 の題 &amp; 続き', 'title だけ']);
        expect(html).toContain('R2 の説明');
        expect(html).toContain('<a class="tag" href="/top?tag=%E5%93%B2%E5%AD%A6">#哲学</a>');
        expect(html).toContain('2026年12月1日');

        for (let i = 3; i < 3 + USER_PAGE_R2_FALLBACK_MAX + 5; i++) publish((`q${i}` + 'xxxxxxxxxx').slice(0, 10), `<title>q${i}</title>`);
        const r = await page();
        expect(r.data.articles).toHaveLength(USER_PAGE_R2_FALLBACK_MAX);
        expect(console.warn).toHaveBeenCalledWith(expect.stringContaining('20 本を超えた分は出さない'));
    });
});

describe('帯・非表示・通報・head', () => {
    const XSS = `<script>alert(1)</script>"'`;
    it('名前・自己紹介・題・タグの <script>・"・\' はエスケープ・script は JSON-LD だけ・on* 属性なし', async () => {
        addProfile({ name: `ア${XSS}`, bio: `一行目\n二行目${XSS}`, links: JSON.stringify([{ kind: 'x', url: 'https://x.com/alice_1' }, { kind: 'web', url: 'https://example.com/a' }]) });
        addRow(pid(1), { title: `題${XSS}`, tags: `タグ${XSS}`, desc: `説明${XSS}` });
        publish(pid(1));
        const { html } = await page();
        expect(html).not.toContain('<script>alert');
        expect([...html.matchAll(/<script\b[^>]*>/g)].map((m) => m[0])).toEqual(['<script type="application/ld+json">']);
        expect(html).not.toMatch(/\son[a-z]+=/i);
        const ld = html.match(/<script type="application\/ld\+json">([^]*?)<\/script>/)[1];
        expect(ld).not.toContain('<');
        expect(JSON.parse(ld)['@type']).toBe('CollectionPage');
        expect(html).toContain('<p class="up-bio">一行目\n二行目&lt;script&gt;');
        expect(html).toContain('<a href="https://x.com/alice_1" target="_blank" rel="nofollow ugc noopener noreferrer"><span class="up-kind">X</span> @alice_1</a>');
        expect(html).toContain('<span class="up-av up-c');   // アイコンの版が無い＝頭文字と色
        expect(html).toContain('<title>ア&lt;script&gt;alert(1)&lt;/script&gt;&quot;&#39; の本棚</title>');
    });
    it('アイコンの版 (16進8桁) があれば ./avatar-<v>.png・ログインの設定が無ければ頭に入口を出さない・og は共通の画像', async () => {
        addProfile({ avatar: '0a1b2c3d' });
        publish(pid(1)); addRow(pid(1));
        const { html } = await page();
        expect(html).toContain('<img class="up-av" src="./avatar-0a1b2c3d.png"');
        expect(html).not.toContain('hub-login');   // login (hubLoginConf) が無い＝入口も /top.js も出さない (#1005)
        expect(html).not.toContain('/top.js');
        expect(html).toContain('<meta property="og:type" content="website">');
        expect(html).toContain('<meta property="og:image" content="https://asayake.org/bookshelf/icons/og-image.png?v=2026102402">');
        expect(html).toContain('<link rel="canonical" href="https://bookshelf.asayake.org/alice/">');
        expect(html).toContain('<meta name="viewport"');
        expect(html).toContain('<meta name="author" content="アリス">'); // 表示名＝今の道の一覧と揃える (#973 step5)
    });
    it('運営が非表示: アイコン・名前・自己紹介・リンクを出さず札と文・名前の所は URL の名前・記事の札は出す', async () => {
        addProfile({ name: '隠れた名前', avatar: '0a1b2c3d', status: 'hidden', bio: '隠れた自己紹介', links: JSON.stringify([{ kind: 'x', url: 'https://x.com/hiddenx' }]) });
        publish(pid(1)); addRow(pid(1), { title: '残る記事' });
        const { html } = await page();
        expect(html).toContain('<p class="up-badge">運営が非表示</p><p class="up-hidden-text">運営がこのプロフィールを非表示にしています。</p>');
        expect(html).toContain('<h1 class="up-name">alice</h1>');
        for (const s of ['隠れた名前', '隠れた自己紹介', 'hiddenx', 'avatar-0a1b2c3d', 'class="up-av']) expect(html).not.toContain(s);
        expect(html).not.toContain('name="author"');
        expect(cardTitles(html)).toEqual(['残る記事']);
    });
    it('足に「このページを通報」＝/report?target=<利用者のページの URL> (通報の頁では kind=profile)', async () => {
        addProfile(); publish(pid(1)); addRow(pid(1));
        const { html } = await page();
        const m = html.match(/<a href="(\/report\?target=[^"]*)">このページを通報<\/a>/);
        expect(m).toBeTruthy();
        const target = new URL(m[1].replace(/&amp;/g, '&'), 'https://bookshelf.asayake.org').searchParams.get('target');
        expect(target).toBe('https://bookshelf.asayake.org/alice/');
        expect(reportTargetInfo(target).kind).toBe('profile');
        expect(html).toContain('<a href="/about">このサイトについて</a>');
    });
});
