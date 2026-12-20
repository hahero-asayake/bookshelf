// @vitest-environment node
// イシュー#962 step3: ハブの管理画面 (/me・/me.js) の骨と記事タブ。配信 Worker (bookshelf-cdn) の fetch を通す (経路を通す)。
// /me.js の動きは、配った HTML を jsdom に置き、配った script をそのまま流して見る (hub は fetch の模擬)。
import { describe, it, expect, beforeEach } from 'vitest';
import { JSDOM } from 'jsdom';
import worker from '../../cf-worker/bookshelf-cdn.js';
import { ME_SCRIPT_VERSION, ME_OFF_TEXT, APP_EDIT_BASE, appEditUrl, ME_RENAME_NOTE } from '../../cf-worker/me-page.js';
import { isReservedTopLevel, isValidUsername } from '../../cf-worker/reserved-usernames.js';
import { HUB_LOGIN_SCRIPT } from '../../cf-worker/top-page.js';
import { makeSqliteD1 } from './helpers/sqlite-d1.js';
import { HUB_KEY_STORE_JS } from '../../cf-worker/hub-key-store.js';

const ORIGIN = 'https://bookshelf.asayake.org';
const HUB = 'https://hub.asayake.org';
const ctx = { waitUntil() {} };
const env = (extra = {}) => ({ KV: { async get() { return null; } }, BUCKET: { async get() { return null; } }, GOOGLE_CLIENT_ID: 'cid', HUB_API_ORIGIN: HUB, ...extra });
const fetchCdn = (path, init = {}) => worker.fetch(new Request(ORIGIN + path, init), init.env || env(), ctx);
beforeEach(() => { globalThis.caches = { default: { async match() { return null; }, async put() {} } }; });
const head = (s) => s.slice(s.indexOf('<body>'), s.indexOf('<main'));

describe('/me のページ (配信)', () => {
    it('200・専用の CSP・no-store・noindex・インラインの script 無し・頭は紹介ページと同じ入口の形', async () => {
        const res = await fetchCdn('/me');
        expect(res.status).toBe(200);
        const csp = res.headers.get('Content-Security-Policy');
        expect(csp).toContain("script-src 'self' https://accounts.google.com/gsi/client");
        expect(csp).toContain(`connect-src 'self' https://accounts.google.com ${HUB}`);
        expect(res.headers.get('Cache-Control')).toBe('no-store');
        expect(res.headers.get('X-Robots-Tag')).toBe('noindex');
        const html = await res.text();
        expect(html).toContain('<meta name="robots" content="noindex,nofollow">');
        expect(html).toContain(`<script src="/me.js?v=${ME_SCRIPT_VERSION}"></script>`);
        expect(html).not.toMatch(/<script>(?!<\/script>)/);
        // GIS の script は押した時に読む (#954) ＝ページには置かない
        expect(html).not.toContain('<script src="https://accounts.google.com/gsi/client"');
        expect(html).toContain('data-google-client-id="cid"');
        // 頭は /top と同じ (ログインの入口とアイコンのメニューも /top の部品・#962 step6 差し戻し)
        expect(head(html)).toBe(head(await (await fetchCdn('/top')).text()));
        expect(head(html)).toContain('id="hub-login"');
    });

    it('タブは ?tab= で開き直せる。知らない値は記事', async () => {
        const cur = async (q) => {
            const html = await (await fetchCdn('/me' + q)).text();
            return [...html.matchAll(/<a class="me-tab" href="\/me\?tab=(\w+)"( aria-current="page")?>([^<]+)<\/a>/g)].map((m) => [m[1], !!m[2], m[3]]);
        };
        expect(await cur('')).toEqual([['posts', true, '記事'], ['stats', false, '数字'], ['settings', false, '設定'], ['likes', false, 'スキした記事'], ['bookmarks', false, 'ブックマークした記事']]);
        expect((await cur('?tab=stats')).map((t) => t[1])).toEqual([false, true, false, false, false]);
        expect((await cur('?tab=settings')).map((t) => t[1])).toEqual([false, false, true, false, false]);
        expect((await cur('?tab=likes')).map((t) => t[1])).toEqual([false, false, false, true, false]);
        expect((await cur('?tab=bookmarks')).map((t) => t[1])).toEqual([false, false, false, false, true]);
        expect((await cur('?tab="><x')).map((t) => t[1])).toEqual([true, false, false, false, false]);
    });

    it('/me.js は JS で配り、鍵は /bookmarks と同じ名前で hub-key-store.js の片を通す (#1005)。innerHTML を使わない', async () => {
        const res = await fetchCdn('/me.js');
        expect(res.status).toBe(200);
        expect(res.headers.get('Content-Type')).toContain('application/javascript');
        const js = await res.text();
        expect(js).toContain("'bookshelf.hub.bookmarksKey'");
        expect(js).toContain("'bookshelf.hub.me'");
        expect(js).toContain(`var HUB = "${HUB}"`);
        expect(js).toContain(HUB_KEY_STORE_JS);
        expect(js.split(HUB_KEY_STORE_JS).join('')).not.toMatch(/localStorage|sessionStorage/);
        // 頭のログインとメニューは /top の script をそのまま前に連ねる。管理画面の部分は innerHTML を使わない
        expect(js.startsWith(HUB_LOGIN_SCRIPT)).toBe(true);
        expect(js.slice(HUB_LOGIN_SCRIPT.length)).not.toContain('innerHTML');
        expect(() => new Function(js)).not.toThrow();
    });

    it('/me/x は 404。me と me.js は利用者名に取れない', async () => {
        expect((await fetchCdn('/me/x')).status).toBe(404);
        expect(isReservedTopLevel('me')).toBe(true);
        expect(isReservedTopLevel('me.js')).toBe(true);
        expect(isValidUsername('me')).toBe(false);
    });

    it('/me を読んでも KV も D1 も読まない', async () => {
        const DB = makeSqliteD1();
        let n = 0;
        const spy = { ...DB, prepare(sql) { n++; return DB.prepare(sql); } };
        const kv = { async get() { n++; return null; } };
        for (const p of ['/me', '/me?tab=stats', '/me.js']) expect((await worker.fetch(new Request(ORIGIN + p), env({ DB: spy, KV: kv }), ctx)).status).toBe(200);
        expect(n).toBe(0);
    });
});

// ---- /me.js の動き (配った HTML と script を jsdom で流す) ----
const ARTS = [
    { publicId: 'AAAAAAAAA1', state: 'published', moderated: false, title: '三体を読み終えて', tags: ['SF'], url: `${ORIGIN}/alice/AAAAAAAAA1/`, publishedAt: '2026-12-02T00:00:00Z', views: 128, likes: 3, bookmarks: 1 },
    { publicId: 'AAAAAAAAA2', state: 'published', moderated: false, title: '新書から5冊', tags: ['仕事'], url: `${ORIGIN}/alice/AAAAAAAAA2/`, publishedAt: '2026-11-20T00:00:00Z', views: 37, likes: 1, bookmarks: 1 },
    { publicId: 'AAAAAAAAA3', state: 'private', moderated: false, title: '冬休みの長編', tags: [], url: `${ORIGIN}/alice/AAAAAAAAA3/`, modifiedAt: '2026-12-15T00:00:00Z', views: 0, likes: 0, bookmarks: 0 },
    { publicId: 'AAAAAAAAA4', state: 'pending', moderated: false, title: 'はじめての一冊', tags: [], url: `${ORIGIN}/alice/AAAAAAAAA4/`, modifiedAt: '2026-12-16T00:00:00Z', views: 0, likes: 0, bookmarks: 0 }
];

async function boot({ key = 'hk_test', tab = '', server }) {
    const html = await (await fetchCdn('/me' + (tab ? `?tab=${tab}` : ''))).text();
    const js = await (await fetchCdn('/me.js')).text();
    const dom = new JSDOM(html.replace(/<script src="\/me\.js[^"]*"><\/script>/, ''), { url: ORIGIN + '/me', runScripts: 'outside-only' });
    const w = dom.window;
    const calls = [];
    if (key) w.localStorage.setItem('bookshelf.hub.bookmarksKey', key);
    w.fetch = async (u, opt = {}) => {
        // 頭のアイコンのメニュー (/top の部品) が読む /usage は数えない
        if (u === `${HUB}/usage`) return { status: 200, ok: true, json: async () => ({ username: 'alice' }) };
        calls.push({ url: u, method: opt.method || 'GET', auth: opt.headers && opt.headers.Authorization, body: typeof opt.body === 'string' ? JSON.parse(opt.body) : (opt.body || null) });
        const [status, body] = server(u, opt);
        return { status, ok: status >= 200 && status < 300, json: async () => body };
    };
    w.eval(js);
    const settle = async () => { for (let i = 0; i < 10; i++) await new Promise((r) => setTimeout(r, 0)); };
    await settle();
    const $ = (s) => w.document.querySelector(s);
    const rows = () => [...w.document.querySelectorAll('#me-list .row')];
    const row = (id) => w.document.querySelector(`#me-list .row[data-id="${id}"]`);
    const menu = (id) => [...row(id).querySelectorAll('.row-menu-box a, .row-menu-box button')].map((e) => e.textContent);
    return { w, $, calls, rows, row, menu, settle };
}

const listServer = (arts, gate = []) => (u) => u === `${HUB}/publish/articles` ? [200, { articles: arts.map((a) => ({ ...a })), autoPublish: false, gate: { name: !gate.includes('name'), username: !gate.includes('username'), missing: gate } }] : [500, {}];

describe('/me.js の記事タブ', () => {
    it('鍵が無ければログインの案内だけ。hub へは何も送らない', async () => {
        const t = await boot({ key: '', server: () => [500, {}] });
        expect(t.$('#me-login').hidden).toBe(false);
        expect(t.$('#me-posts').hidden).toBe(true);
        expect(t.calls).toEqual([]);
    });

    it('切り替え off の人 (口が 404) は2文の知らせだけ', async () => {
        const t = await boot({ server: () => [404, { error: 'not found' }] });
        expect(t.calls.map((c) => [c.url, c.auth])).toEqual([[`${HUB}/publish/articles`, 'Bearer hk_test']]);
        expect(t.$('#me-off').hidden).toBe(false);
        expect(t.$('#me-off').textContent).toBe(ME_OFF_TEXT);
        expect(ME_OFF_TEXT.split('。').filter(Boolean)).toHaveLength(2);
        expect(t.$('#me-posts').hidden).toBe(true);
        expect(t.$('#me-login').hidden).toBe(true);
    });

    it('数字・設定のタブでも off の人は同じ知らせ', async () => {
        for (const tab of ['stats', 'settings']) {
            const t = await boot({ tab, server: () => [404, {}] });
            expect(t.calls[0].url).toBe(tab === 'stats' ? `${HUB}/me/stats?period=28` : `${HUB}/me/settings`);
            expect(t.$('#me-off').hidden).toBe(false);
        }
    });

    it('鍵が切れた (401) ら鍵を消してログインの案内', async () => {
        const t = await boot({ server: () => [401, {}] });
        expect(t.$('#me-login').hidden).toBe(false);
        expect(t.w.localStorage.getItem('bookshelf.hub.bookmarksKey')).toBe(null);
        expect(t.$('#me-error').textContent).toBe('ログインが切れています。もう一度ログインしてください。');
    });

    it('札・数字・行の …。「記事を開く」は公開中の行だけ。公開待ちは足りない物を1文で出して設定タブへ', async () => {
        const t = await boot({ server: listServer(ARTS, ['username', 'name']) });
        expect(t.rows().map((r) => r.dataset.id)).toEqual(['AAAAAAAAA4', 'AAAAAAAAA3', 'AAAAAAAAA1', 'AAAAAAAAA2']);   // 新しい順
        const meta = t.row('AAAAAAAAA1').querySelector('.row-meta').textContent;
        expect(meta).toContain('公開中');
        expect(meta).toContain('閲覧 128');
        expect(meta).toContain('スキ 3');
        expect(meta).toContain('ブックマーク 1');
        expect(t.menu('AAAAAAAAA1')).toEqual(['非公開にする', 'アプリで編集', '記事を開く', 'URL をコピー']);
        expect(t.menu('AAAAAAAAA3')).toEqual(['公開する', 'アプリで編集', 'URL をコピー']);
        expect(t.row('AAAAAAAAA1').querySelector('.row-menu-box a').getAttribute('href')).toBe(appEditUrl('AAAAAAAAA1'));
        expect(t.row('AAAAAAAAA3').querySelector('.badge').textContent).toBe('非公開');
        const note = t.row('AAAAAAAAA4').querySelector('.row-note');
        expect(t.row('AAAAAAAAA4').querySelector('.badge').textContent).toBe('公開待ち');
        expect(note.textContent).toBe('公開するにはURL の名前と名前の設定が要ります。設定を開く');
        expect(note.querySelector('a').getAttribute('href')).toBe('/me?tab=settings');
        // 削除・ピン留めは置かない
        expect(t.$('#me-posts').textContent).not.toMatch(/削除|ピン留め/);
        // 運営が非表示の記事が無い時は、その絞り込みも出さない
        expect([...t.w.document.querySelectorAll('#me-filter .chip')].map((b) => b.textContent)).toEqual(['すべて 4', '公開中 2', '非公開 1', '公開待ち 1']);
    });

    it('運営が非表示の記事が在る時だけ札と絞り込みが出て、公開しても配信は止まる旨を1文で出す。記事を開くは出さない', async () => {
        const arts = [...ARTS.slice(0, 3), { ...ARTS[1], publicId: 'AAAAAAAAA5', title: '隠された記事', moderated: true, url: `${ORIGIN}/alice/AAAAAAAAA5/` }];
        const t = await boot({ server: listServer(arts) });
        const r = t.row('AAAAAAAAA5');
        expect(r.querySelector('.badge').textContent).toBe('運営が非表示');
        expect(r.querySelector('.row-note').textContent).toBe('運営が非表示にしたため、公開にしても運営が戻すまで配信されません。');
        expect(t.menu('AAAAAAAAA5')).not.toContain('記事を開く');
        const chips = [...t.w.document.querySelectorAll('#me-filter .chip')];
        expect(chips.map((b) => b.textContent)).toEqual(['すべて 4', '公開中 2', '非公開 1', '公開待ち 0', '運営が非表示 1']);
        chips[4].click();
        expect(t.rows().map((x) => x.dataset.id)).toEqual(['AAAAAAAAA5']);
    });

    it('検索はタイトルとタグ・状態の絞り込み・並べ替え', async () => {
        const t = await boot({ server: listServer(ARTS) });
        const q = t.$('#me-q');
        q.value = 'sf'; q.dispatchEvent(new t.w.Event('input'));
        expect(t.rows().map((r) => r.dataset.id)).toEqual(['AAAAAAAAA1']);
        q.value = '長編'; q.dispatchEvent(new t.w.Event('input'));
        expect(t.rows().map((r) => r.dataset.id)).toEqual(['AAAAAAAAA3']);
        q.value = 'ない語'; q.dispatchEvent(new t.w.Event('input'));
        expect(t.rows()).toHaveLength(0);
        expect(t.$('#me-empty').hidden).toBe(false);
        q.value = ''; q.dispatchEvent(new t.w.Event('input'));
        [...t.w.document.querySelectorAll('#me-filter .chip')][1].click();   // 公開中
        expect(t.rows().map((r) => r.dataset.id)).toEqual(['AAAAAAAAA1', 'AAAAAAAAA2']);
        [...t.w.document.querySelectorAll('#me-filter .chip')][0].click();
        const s = t.$('#me-sort');
        s.value = 'views'; s.dispatchEvent(new t.w.Event('change'));
        expect(t.rows()[0].dataset.id).toBe('AAAAAAAAA1');
        s.value = 'old'; s.dispatchEvent(new t.w.Event('change'));
        expect(t.rows()[0].dataset.id).toBe('AAAAAAAAA2');
    });

    it('選んでまとめて公開する＝POST /publish/visibility に ids を送り、札を変えて知らせる', async () => {
        const server = (u, opt) => {
            if (u === `${HUB}/publish/visibility`) {
                const { ids } = JSON.parse(opt.body);
                return [200, { ok: true, gate: [], results: ids.map((id) => ({ publicId: id, state: 'published' })) }];
            }
            return listServer(ARTS)(u);
        };
        const t = await boot({ server });
        expect(t.$('#me-bulk').hidden).toBe(true);
        t.$('#me-select').click();
        expect(t.$('#me-bulk').hidden).toBe(false);
        expect(t.$('#me-bulk-pub').disabled).toBe(true);
        t.row('AAAAAAAAA3').querySelector('input[type=checkbox]').click();
        t.row('AAAAAAAAA4').querySelector('input[type=checkbox]').click();
        expect(t.$('#me-bulk-count').textContent).toBe('2件を選択中');
        t.$('#me-bulk-pub').click();
        await t.settle();
        const post = t.calls.find((c) => c.method === 'POST');
        expect(post.url).toBe(`${HUB}/publish/visibility`);
        expect(post.auth).toBe('Bearer hk_test');
        expect(post.body).toEqual({ ids: ['AAAAAAAAA3', 'AAAAAAAAA4'], publish: true });
        expect(t.$('#me-status').textContent).toBe('2件を公開しました。');
        expect(t.row('AAAAAAAAA3').querySelector('.badge').textContent).toBe('公開中');
        expect(t.menu('AAAAAAAAA3')).toContain('記事を開く');
    });

    it('行の … から非公開にする＝その1件だけを送る。門が足りない公開は公開待ちと知らせる', async () => {
        let gate = [];
        const server = (u, opt) => {
            if (u === `${HUB}/publish/visibility`) {
                const { ids, publish } = JSON.parse(opt.body);
                return [200, { ok: true, gate, results: ids.map((id) => ({ publicId: id, state: publish ? (gate.length ? 'pending' : 'published') : 'private' })) }];
            }
            return listServer(ARTS)(u);
        };
        const t = await boot({ server });
        [...t.row('AAAAAAAAA1').querySelectorAll('.row-menu-box button')].find((b) => b.textContent === '非公開にする').click();
        await t.settle();
        expect(t.calls.at(-1).body).toEqual({ ids: ['AAAAAAAAA1'], publish: false });
        expect(t.$('#me-status').textContent).toBe('1件を非公開にしました。');
        gate = ['name'];
        [...t.row('AAAAAAAAA1').querySelectorAll('.row-menu-box button')].find((b) => b.textContent === '公開する').click();
        await t.settle();
        expect(t.$('#me-status').textContent).toBe('1件を公開待ちにしました。');
        expect(t.row('AAAAAAAAA1').querySelector('.row-note').textContent).toBe('公開するには名前の設定が要ります。設定を開く');
    });
});

// ---- #962 step4: 数字タブ・設定タブ・「アプリで編集」のリンクの形 ----
const STATS = {
    period: '28', from: '2026-11-20', to: '2026-12-17',
    totals: { views: 165, likes: 4, bookmarks: 2, articles: 2 },
    daily: [{ day: '2026-12-15', views: 10 }, { day: '2026-12-16', views: 0 }, { day: '2026-12-17', views: 5 }],
    articles: [
        { publicId: 'AAAAAAAAA1', title: '三体を読み終えて', url: `${ORIGIN}/alice/AAAAAAAAA1/`, views: 128, likes: 3, bookmarks: 1 },
        { publicId: 'AAAAAAAAA2', title: '新書から5冊', url: `${ORIGIN}/alice/AAAAAAAAA2/`, views: 37, likes: 1, bookmarks: 1 }
    ]
};
const SETTINGS = {
    autoPublish: true, affiliateTag: '', username: 'alice', unlisted: false,
    name: '本の虫', bio: '週に1冊。', links: [{ kind: 'x', url: 'https://x.com/honnomushi' }], avatarUrl: null, hidden: false,
    limits: { name: 30, bio: 160, bioLines: 5, links: 5 }, gate: { name: true, username: true, missing: [] }
};

describe('/me.js の数字タブ', () => {
    it('合計4つ・日ごとの棒・記事ごとの表 (ブックマークの列あり)。期間の札で読み直す', async () => {
        const t = await boot({ tab: 'stats', server: (u) => u.startsWith(`${HUB}/me/stats?period=`) ? [200, STATS] : [500, {}] });
        expect(t.$('#me-stats').hidden).toBe(false);
        expect([...t.w.document.querySelectorAll('#me-totals .tile')].map((e) => e.textContent)).toEqual(['閲覧165', 'スキ4', 'ブックマーク2', '公開中の記事2']);
        const bars = [...t.w.document.querySelectorAll('#me-graph span')];
        expect(bars.map((b) => b.style.height)).toEqual(['100%', '2%', '50%']);
        expect(t.$('#me-graph-from').textContent).toBe('12月15日');
        expect([...t.w.document.querySelectorAll('.tbl thead th')].map((e) => e.textContent)).toEqual(['記事', '閲覧', 'スキ', 'ブックマーク']);
        const rows = [...t.w.document.querySelectorAll('#me-stats-rows tr')].map((r) => [...r.children].map((c) => c.textContent));
        expect(rows).toEqual([['三体を読み終えて', '128', '3', '1'], ['新書から5冊', '37', '1', '1']]);
        expect(t.w.document.body.textContent).not.toMatch(/流入元|読了率/);
        t.$('#me-period .chip[data-p="7"]').click();
        await t.settle();
        expect(t.calls.map((c) => c.url)).toEqual([`${HUB}/me/stats?period=28`, `${HUB}/me/stats?period=7`]);
        expect(t.$('#me-period .chip[data-p="7"]').getAttribute('aria-pressed')).toBe('true');
    });
});

describe('/me.js の設定タブ', () => {
    const server = (extra = {}) => (u, opt = {}) => {
        if (u === `${HUB}/me/settings`) return [200, { ...SETTINGS, ...extra }];
        if (u === `${HUB}/publish/settings`) return [200, { ok: true }];
        if (u === `${HUB}/profile`) return [200, { ok: true }];
        if (u === `${HUB}/username`) return opt.body && JSON.parse(opt.body).username === 'taken' ? [409, { error: 'username taken' }] : [200, { username: 'bob' }];
        if (u === `${HUB}/account`) return [200, { ok: true }];
        return [500, {}];
    };
    it('値を描く。タグは表示だけ (欄が無い)・字数の上限は口の limits・転送の注記', async () => {
        const t = await boot({ tab: 'settings', server: server() });
        expect(t.$('#me-auto').checked).toBe(true);
        expect(t.$('#me-tag').textContent).toBe('未設定');
        expect(t.w.document.querySelector('#me-settings input[id*=tag]')).toBe(null);
        expect(t.$('#me-name').value).toBe('本の虫');
        expect(t.$('#me-name-max').textContent).toBe('30');
        expect(t.$('#me-bio-count').textContent).toBe('5／160');
        expect([...t.w.document.querySelectorAll('#me-links input')].map((i) => i.value)).toEqual(['https://x.com/honnomushi']);
        expect(t.$('#me-uname').value).toBe('alice');
        expect(t.$('#me-settings').textContent).toContain(ME_RENAME_NOTE);
        expect(t.$('#me-open-page').getAttribute('href')).toBe(`${ORIGIN}/alice/`);
    });
    it('自動で公開の切り替えは POST /publish/settings。保存は PUT /profile (リンクの種類をホストで決める) → 名前を変えた時だけ POST /username', async () => {
        const t = await boot({ tab: 'settings', server: server() });
        t.$('#me-auto').checked = false;
        t.$('#me-auto').dispatchEvent(new t.w.Event('change'));
        await t.settle();
        expect(t.calls.at(-1)).toMatchObject({ url: `${HUB}/publish/settings`, method: 'POST', body: { autoPublish: false } });
        expect(t.$('#me-status').textContent).toBe('push 時の自動の公開を止めました。');
        t.$('#me-link-add').click();
        const inp = t.w.document.querySelectorAll('#me-links input')[1];
        inp.value = 'https://example.com/blog';
        inp.dispatchEvent(new t.w.Event('input', { bubbles: true }));
        t.$('#me-save').click();
        await t.settle();
        const put = t.calls.find((c) => c.url === `${HUB}/profile`);
        expect(put).toMatchObject({ method: 'PUT', body: { displayName: '本の虫', bio: '週に1冊。', links: [{ kind: 'x', url: 'https://x.com/honnomushi' }, { kind: 'web', url: 'https://example.com/blog' }] } });
        expect(t.calls.some((c) => c.url === `${HUB}/username`)).toBe(false);
        expect(t.$('#me-status').textContent).toBe('保存しました。');
        // 保存の後は変わっていない＝押せない
        expect(t.$('#me-save').disabled).toBe(true);
        t.$('#me-uname').value = 'taken';
        t.$('#me-uname').dispatchEvent(new t.w.Event('input', { bubbles: true }));
        expect(t.$('#me-save').disabled).toBe(false);
        t.$('#me-save').click();
        await t.settle();
        expect(t.calls.at(-1)).toMatchObject({ url: `${HUB}/username`, method: 'POST', body: { username: 'taken' } });
        expect(t.$('#me-error').textContent).toBe('この URL の名前は使われています。別の名前を入れてください。');
    });
    it('一覧に出さない印の人はプロフィールの欄を出さない', async () => {
        const t = await boot({ tab: 'settings', server: server({ unlisted: true, name: '', links: [] }) });
        expect(t.$('#me-prof').hidden).toBe(true);
        expect(t.$('#me-prof-note').hidden).toBe(false);
    });
    it('退会は確かめの面を挟んで DELETE /account・鍵を消す。ログアウトも鍵を消す', async () => {
        const t = await boot({ tab: 'settings', server: server() });
        t.$('#me-leave').click();
        expect(t.$('#me-leave-box').hidden).toBe(false);
        expect(t.calls.some((c) => c.url === `${HUB}/account`)).toBe(false);
        t.$('#me-leave-cancel').click();
        expect(t.$('#me-leave-box').hidden).toBe(true);
        t.$('#me-leave').click();
        t.$('#me-leave-go').click();
        await t.settle();
        expect(t.calls.at(-1)).toMatchObject({ url: `${HUB}/account`, method: 'DELETE' });
        expect(t.w.localStorage.getItem('bookshelf.hub.bookmarksKey')).toBe(null);
        const t2 = await boot({ tab: 'settings', server: server() });
        t2.$('#me-logout').click();
        expect(t2.w.localStorage.getItem('bookshelf.hub.bookmarksKey')).toBe(null);
    });
});

describe('「アプリで編集」のリンクの形', () => {
    it('アプリの入口 + #/publish?pid=<publicId>。router は pid の着地に当てる (#966・#/publish/<id> と取り違えない)', async () => {
        const { readFileSync } = await import('node:fs');
        const win = {};
        new Function('window', readFileSync(new URL('../../js/router.js', import.meta.url), 'utf8'))(win);
        const r = Object.create(win.BookshelfRouter.prototype);
        const url = appEditUrl('AbC0123xyZ');
        expect(url).toBe(`${APP_EDIT_BASE}#/publish?pid=AbC0123xyZ`);
        expect(r.parse(url.slice(url.indexOf('#')))).toEqual({ view: 'publish', pid: 'AbC0123xyZ' });
        expect(r.parse('#/publish/AbC0123xyZ')).toEqual({ view: 'publish', id: 'AbC0123xyZ' });
    });
});
