// @vitest-environment node
// 通報専用ページ (bookshelf.asayake.org/report・イシュー#408・ハヘロ決裁2026-11-01「B」)。
// 通報は /public (ユーザー公開ページ) の中では受け付けず、ハブのオリジン上の専用ページで Google ログイン
// (GIS) 〜送信まで完結させる。このページだけ専用 CSP で GIS と通報 API への通信を許可し、/public の CSP
// (ADR-032: script-src 無し) には一切手を入れない。
import { describe, it, expect, beforeEach } from 'vitest';
import worker from '../../cf-worker/bookshelf-cdn.js';
import { renderReportPage, renderReportScript, reportPageCsp, reportTargetInfo, REPORT_CATEGORIES } from '../../cf-worker/report-page.js';
import { isReservedTopLevel } from '../../cf-worker/reserved-usernames.js';

function makeKV(initial = {}) {
    const store = new Map(Object.entries(initial).map(([k, v]) => [k, typeof v === 'string' ? v : JSON.stringify(v)]));
    return {
        async get(k, type) { const v = store.get(k); if (v == null) return null; return type === 'json' ? JSON.parse(v) : v; },
        async put(k, v) { store.set(k, v); },
        async list() { return { keys: [] }; }
    };
}
function makeBucket(files = {}) {
    return { async get(key) { const b = files[key]; return b == null ? null : { body: b, httpEtag: '"e"' }; }, async head() { return null; } };
}
const env = (extra = {}) => ({ KV: makeKV(), BUCKET: makeBucket(), GOOGLE_CLIENT_ID: 'test-client-id', HUB_API_ORIGIN: 'https://hub.asayake.org', ...extra });
const ctx = { waitUntil() {} };

beforeEach(() => {
    globalThis.caches = { default: { async match() { return null; }, async put() {} } };
});

describe('reportPageCsp', () => {
    it('/public の CSP (ADR-032: script-src 無し) とは別に、GIS の script/frame と hubOrigin への connect を許可する', () => {
        const csp = reportPageCsp('https://hub.asayake.org');
        expect(csp).toContain("script-src 'self' https://accounts.google.com/gsi/client");
        expect(csp).toContain('frame-src https://accounts.google.com');
        expect(csp).toContain("connect-src 'self' https://accounts.google.com https://hub.asayake.org");
        expect(csp).toContain("form-action 'none'");   // 送信は fetch のみ・<form> 素送信はしない
    });

    it('style-src は accounts.google.com を含む(回帰: GISボタンがgsi/styleを読もうとしてブロックされていた・本番実機確認で検出)', () => {
        const csp = reportPageCsp('https://hub.asayake.org');
        expect(csp).toContain("style-src 'unsafe-inline' https://accounts.google.com");
    });
});

describe('renderReportPage', () => {
    it('target が妥当な URL なら対象表示・ログイン導線・フォーム(非表示)が出る', () => {
        const html = renderReportPage({ target: 'https://bookshelf.asayake.org/taro/pub-test01/', googleClientId: 'cid' });
        expect(html).toContain('https://bookshelf.asayake.org/taro/pub-test01/');
        expect(html).toContain('id="gsi-btn-wrap"');
        expect(html).toMatch(/<form id="report-form" hidden/);
        expect(html).toContain('/report.js?v=5');
        REPORT_CATEGORIES.forEach(([v]) => expect(html).toContain(`value="${v}"`));
    });

    it('インラインscriptを一切出さない(回帰: 本番実機確認で、専用CSPのscript-srcにunsafe-inline/nonceが無いためインラインscriptはブロックされると判明。値はdata-target/data-google-client-id属性で渡す)', () => {
        const html = renderReportPage({ target: 'https://bookshelf.asayake.org/taro/pub-test01/', googleClientId: 'cid' });
        expect(html).not.toMatch(/<script>(?!<\/script>)/);   // <script src=…> はOK、中身入りの<script>…</script>はNG
        expect(html).toContain('id="report-root"');
        expect(html).toContain('data-target="https://bookshelf.asayake.org/taro/pub-test01/"');
        expect(html).toContain('data-google-client-id="cid"');
    });

    it('target が無い/不正なら案内文のみでフォームを出さない(誤送信防止)', () => {
        const html1 = renderReportPage({ target: '', googleClientId: 'cid' });
        expect(html1).not.toContain('id="report-form"');
        expect(html1).toContain('通報の対象を読み取れませんでした');

        const html2 = renderReportPage({ target: 'javascript:alert(1)', googleClientId: 'cid' });
        expect(html2).not.toContain('id="report-form"');
    });

    it('target 文字列は HTML エスケープされる (XSS対策)', () => {
        const html = renderReportPage({ target: 'https://example.com/"><script>x</script>', googleClientId: 'cid' });
        expect(html).not.toContain('<script>x</script>');
    });
});

describe('renderReportScript', () => {
    it('hubApiOrigin へ /session (ログイン) と /community/report (送信) を fetch する。cookie は使わず hub-key-store.js の片でキーを置く (#1005)', () => {
        const js = renderReportScript('https://hub.asayake.org');
        expect(js).toContain("fetch('https://hub.asayake.org/session'");
        expect(js).toContain("fetch('https://hub.asayake.org/community/report'");
        expect(js).toContain('hubKeys.setKey');
        expect(js).not.toContain('sessionStorage.');
        expect(js).not.toContain('document.cookie');
    });

    it('GISの準備判定(ポーリング側とinitGsi側)は同じ関数(gsiReady)を使う(回帰: 本番実機確認で、google.accountsは先に生えるがgoogle.accounts.idがやや遅れて生える瞬間があり、判定がずれているとボタンが永久に描画されないバグを検出)', () => {
        const js = renderReportScript('https://hub.asayake.org');
        expect(js).toContain('function gsiReady()');
        expect((js.match(/gsiReady\(\)/g) || []).length).toBeGreaterThanOrEqual(3);   // 定義1 + if(gsiReady())初回 + ポーリング内2箇所
        expect(js).not.toMatch(/window\.google\s*&&\s*window\.google\.accounts\)/);   // .id を見ない旧判定が残っていないこと
    });
});

describe('bookshelf-cdn Worker: /report ルーティング (イシュー#408)', () => {
    it('GET /report?target=... は 200・専用 CSP (script-src に accounts.google.com を含む)・noindex', async () => {
        const target = 'https://bookshelf.asayake.org/taro/pub-test01/';
        const res = await worker.fetch(new Request(`https://bookshelf.asayake.org/report?target=${encodeURIComponent(target)}`), env(), ctx);
        expect(res.status).toBe(200);
        const csp = res.headers.get('Content-Security-Policy');
        expect(csp).toContain('accounts.google.com');
        expect(res.headers.get('X-Robots-Tag')).toBe('noindex');
        expect(res.headers.get('Cache-Control')).toBe('no-store');
        expect(await res.text()).toContain(target);
    });

    it('GET /report.js は application/javascript を長めにキャッシュして配信する', async () => {
        const res = await worker.fetch(new Request('https://bookshelf.asayake.org/report.js'), env(), ctx);
        expect(res.status).toBe(200);
        expect(res.headers.get('Content-Type')).toContain('javascript');
        expect(await res.text()).toContain('/session');
    });

    it('/<username>/ 配信 (/public 相当) の CSP は ADR-032 のまま変わらない (script-src 無し)', async () => {
        const KV = makeKV({ 'uname:taro-books': { uid: 'u1', siteId: 'site1' } });
        const BUCKET = makeBucket({ 'sites/site1/index.html': '<html>profile</html>' });
        const res = await worker.fetch(new Request('https://bookshelf.asayake.org/taro-books/'), env({ KV, BUCKET }), ctx);
        expect(res.status).toBe(200);
        const csp = res.headers.get('Content-Security-Policy');
        expect(csp).toContain("default-src 'none'");
        expect(csp).not.toContain('accounts.google.com');
    });

    it('"report"・"report.js" は username として予約済み (isReservedTopLevel)', () => {
        expect(isReservedTopLevel('report')).toBe(true);
        expect(isReservedTopLevel('report.js')).toBe(true);
    });
});

// イシュー#814 (P08・P18): 共通の頭と色・対象の種類とリンク・戻る道。bookshelf-cdn の fetch を通して見る。
describe('通報の頁: 頭・対象の種類・戻る道 (イシュー#814)', () => {
    const get = async (target) => {
        const q = target == null ? '' : `?target=${encodeURIComponent(target)}`;
        const res = await worker.fetch(new Request(`https://bookshelf.asayake.org/report${q}`), env(), ctx);
        expect(res.status).toBe(200);
        return { html: await res.text(), csp: res.headers.get('Content-Security-Policy') };
    };
    const hrefs = (html) => [...html.matchAll(/<a\b[^>]*\bhref="([^"]*)"/g)].map((m) => m[1]);
    const ARTICLE = 'https://bookshelf.asayake.org/taro/6h8aVAy0YP/';
    const PROFILE = 'https://bookshelf.asayake.org/taro/';

    it('共通の頭 (サービス名→/top・右のボタン「記事を書く」→アプリ・#1009) と色の名前が出る。CSP は変わらない', async () => {
        for (const t of [ARTICLE, PROFILE, null]) {
            const { html, csp } = await get(t);
            expect(html).toMatch(/<header class="hub-head">[\s\S]*<a class="hub-brand" href="\/top">Asayake Reads<\/a>[\s\S]*<a class="hub-action" href="https:\/\/asayake\.org\/bookshelf\/">記事を書く<\/a>/);
            expect(html).toContain('--hub-accent: #0b5c47');
            expect(html).toContain('class="hub-main report-main"');
            expect(csp).toBe(reportPageCsp('https://hub.asayake.org'));
        }
    });

    it('記事の URL: 題「この記事を通報」・対象の種類「記事」・URL はリンク・送る前と後の戻る道', async () => {
        const { html } = await get(ARTICLE);
        expect(html).toContain('<h1>この記事を通報</h1>');
        expect(html).toContain('通報する対象：記事<');
        expect(html).toContain(`<a class="target-url" href="${ARTICLE}">`);
        expect(html).toContain('data-kind="article"');
        expect(html).toMatch(/<a class="back"[^>]*href="https:\/\/bookshelf\.asayake\.org\/taro\/6h8aVAy0YP\/">やめて元のページへ戻る<\/a>/);
        expect(html).toMatch(/<p class="back-row" id="report-back" hidden><a class="back" href="https:\/\/bookshelf\.asayake\.org\/taro\/6h8aVAy0YP\/">元のページへ戻る<\/a><\/p>/);
    });

    it('利用者の頁の URL: 題「プロフィール・本棚を通報」・対象の種類「利用者の頁（プロフィール）」', async () => {
        const { html } = await get(PROFILE);
        expect(html).toContain('<h1>プロフィール・本棚を通報</h1>');
        expect(html).toContain('通報する対象：利用者のページ（プロフィール）<');
        expect(html).toContain(`<a class="target-url" href="${PROFILE}">`);
        expect(html).toContain('data-kind="profile"');
    });

    it('対象なしは題が今のまま・フォームも戻る道も無い', async () => {
        const { html } = await get(null);
        expect(html).toContain('<h1>この記事・本棚を通報</h1>');
        expect(html).not.toContain('id="report-form"');
        expect(html).not.toContain('元のページへ戻る');
    });

    it('javascript: と外のサイトの URL は a の href にならない (外のサイトは文字だけ・題は今のまま)', async () => {
        for (const t of ['javascript:alert(1)', 'https://evil.example/', 'https://evil.example/taro/6h8aVAy0YP/', 'https://bookshelf.asayake.org.evil.example/taro/', 'https://bookshelf.asayake.org/public/site1/']) {
            const { html } = await get(t);
            const hs = hrefs(html.replace(/<a class="hub-login"[^>]*>/, ''));   // 頭のログインの入口 (#1005) は除く
            // 残るのは頭の名前 (/top) と頭の「記事を書く」(アプリ・#1009) だけ
            expect(hs.every((h) => h === '/top' || h === 'https://asayake.org/bookshelf/')).toBe(true);
            expect(html).not.toContain('元のページへ戻る');
            expect(html).toContain('<h1>この記事・本棚を通報</h1>');
            if (t.startsWith('https:')) expect(html).toContain(`<span class="target-url">${t}</span>`);
        }
    });

    it('reportTargetInfo: URL の形で種類を決める', () => {
        expect(reportTargetInfo(ARTICLE)).toEqual({ kind: 'article', link: true });
        expect(reportTargetInfo(PROFILE)).toEqual({ kind: 'profile', link: true });
        expect(reportTargetInfo('https://bookshelf.asayake.org/taro/6h8aVAy0YP/x/')).toEqual({ kind: 'other', link: false });
        expect(reportTargetInfo('https://bookshelf.asayake.org/TARO/')).toEqual({ kind: 'other', link: false });
        expect(reportTargetInfo('http://bookshelf.asayake.org/taro/')).toEqual({ kind: 'other', link: false });
    });

    it('「すでに通報しています」の文は種類で出し分け、送った後に戻る道を出す (report.js)', () => {
        const js = renderReportScript('https://hub.asayake.org');
        expect(js).toContain("article: 'この記事はすでに通報しています。'");
        expect(js).toContain("profile: 'このページはすでに通報しています。'");
        expect(js).toContain("DUP[cfg.kind] || DUP.other");
        expect(js).toContain("$('report-back')");
        new Function(js);   // 文法が壊れていない
    });

    it('送った後の知らせ (#report-done) は、隠すフォームの外に在る', async () => {
        const { html } = await get(ARTICLE);
        const formEnd = html.indexOf('</form>');
        expect(html.indexOf('id="report-done"')).toBeGreaterThan(formEnd);
    });
});

// イシュー#862: 通報の種類を対象ごとに出し分ける (radio)・対象の名前の行。bookshelf-cdn の fetch を通して見る。
describe('通報の頁: 種類の出し分けと対象の名前 (イシュー#862)', () => {
    const ARTICLE = 'https://bookshelf.asayake.org/taro/6h8aVAy0YP/';
    const PROFILE = 'https://bookshelf.asayake.org/taro/';
    // D1 の見本: prepare(sql).bind(...).first() の形だけ。sql の頭で行を返し分ける
    const makeDB = ({ profile = null, site = null, throws = false } = {}) => ({
        prepare(sql) {
            return { bind() { return { async first() {
                if (throws) throw new Error('d1 down');
                if (/FROM profiles/.test(sql) && !/FROM sites/.test(sql)) return profile;
                if (/FROM sites/.test(sql)) return site;
                return null;
            } }; } };
        }
    });
    const get = async (target, extra = {}) => {
        const res = await worker.fetch(new Request(`https://bookshelf.asayake.org/report?target=${encodeURIComponent(target)}`), env(extra), ctx);
        expect(res.status).toBe(200);
        return { html: await res.text(), headers: Object.fromEntries(res.headers) };
    };
    const radios = (html) => [...html.matchAll(/<label class="radio-row"><input type="radio" name="report-category" value="([^"]*)" required><span>([^<]*)<\/span><\/label>/g)].map((m) => [m[1], m[2]]);

    it('利用者の頁は4つ (モックの文)・記事と形の分からない対象は今までの5つ。select は出さない', async () => {
        expect(radios((await get(PROFILE)).html)).toEqual([
            ['profile_content', '不適切なアイコン・自己紹介'], ['spam', '宣伝・詐欺のリンク'],
            ['impersonation', '他人になりすましている'], ['other', 'その他']
        ]);
        const before = [['spam', 'スパム・宣伝'], ['abuse', '誹謗中傷・嫌がらせ'], ['illegal', '違法・犯罪予告'], ['discrimination', '差別・侮辱'], ['other', 'その他']];
        expect(radios((await get(ARTICLE)).html)).toEqual(before);
        expect(radios((await get('https://example.com/x')).html)).toEqual(before);
        expect(REPORT_CATEGORIES).toEqual(before);
        for (const t of [PROFILE, ARTICLE]) {
            const { html } = await get(t);
            expect(html).not.toContain('<select');
            expect(html).toMatch(/<fieldset class="field" id="report-category">\s*<legend>通報の種類 <span[^>]*>必須<\/span><\/legend>/);
            expect(html).toContain('<button type="submit" id="report-submit" class="primary">通報を送る</button>');
            expect(html).toContain('/report.js?v=5');
            expect(html).not.toContain('/report.js?v=3');
        }
    });

    it('/report.js は選ばれた radio を name で読む (select の値は読まない)', () => {
        const js = renderReportScript('https://hub.asayake.org');
        expect(js).toContain(`document.querySelector('input[name="report-category"]:checked')`);
        expect(js).not.toContain(`$('report-category') || {}).value`);
    });

    it('利用者の頁: 札→太字「{表示名} の本棚」→URL の順。uid は出さない', async () => {
        const KV = makeKV({ 'uname:taro': { uid: 'u-secret-1', siteId: 's1' } });
        const { html } = await get(PROFILE, { KV, DB: makeDB({ profile: { display_name: 'ハヘロ' } }) });
        expect(html).toContain(`<span class="target-kind">通報する対象：利用者のページ（プロフィール）</span><span class="target-name">ハヘロ の本棚</span><a class="target-url" href="${PROFILE}">`);
        expect(html).not.toContain('u-secret-1');
    });

    it('利用者の頁: 表示名が無い・隠した人 (行なし) は URL の名前・KV に無い/墓標は名前の行なし', async () => {
        const KV = makeKV({ 'uname:taro': { uid: 'u1' } });
        expect((await get(PROFILE, { KV, DB: makeDB({ profile: null }) })).html).toContain('<span class="target-name">taro の本棚</span>');
        expect((await get(PROFILE, { KV, DB: makeDB({ profile: { display_name: '  ' } }) })).html).toContain('<span class="target-name">taro の本棚</span>');
        expect((await get(PROFILE, { DB: makeDB({ profile: { display_name: 'X' } }) })).html).not.toContain('class="target-name"');
        const KVt = makeKV({ 'uname:taro': { tombstone: true } });
        expect((await get(PROFILE, { KV: KVt, DB: makeDB({ profile: { display_name: 'X' } }) })).html).not.toContain('class="target-name"');
    });

    it('記事: 太字で題＋小さく「{表示名} の本棚の記事」・索引に無ければ名前の行なし・D1 の例外でも頁は出る', async () => {
        const { html } = await get(ARTICLE, { DB: makeDB({ site: { title: '冬に読む本', author_name: 'ハヘロ' } }) });
        expect(html).toContain(`<span class="target-kind">通報する対象：記事</span><span class="target-name">冬に読む本</span><span class="target-owner">ハヘロ の本棚の記事</span><a class="target-url" href="${ARTICLE}">`);
        expect((await get(ARTICLE, { DB: makeDB({ site: { title: 'T', author_name: null } }) })).html).toContain('<span class="target-owner">taro の本棚の記事</span>');
        expect((await get(ARTICLE, { DB: makeDB({ site: null }) })).html).not.toContain('class="target-name"');
        const r = await get(ARTICLE, { DB: makeDB({ throws: true }) });
        expect(r.html).not.toContain('class="target-name"');
        expect(r.html).toContain('<h1>この記事を通報</h1>');
    });

    it('<script> 入りの名前と題はタグにならない (esc を通す・href には使わない)', async () => {
        const { html } = await get(ARTICLE, { DB: makeDB({ site: { title: '<script>alert(1)</script>', author_name: '<img src=x onerror=1>' } }) });
        expect(html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
        expect(html).toContain('&lt;img src=x onerror=1&gt; の本棚の記事');
        expect(html).not.toContain('<script>alert');
        expect(html).not.toContain('<img src=x');
        const KV = makeKV({ 'uname:taro': { uid: 'u1' } });
        const p = (await get(PROFILE, { KV, DB: makeDB({ profile: { display_name: '"><script>x</script>' } }) })).html;
        expect(p).toContain('&quot;&gt;&lt;script&gt;x&lt;/script&gt; の本棚');
    });

    it('renderReportPage: targetName が null・形の分からない対象では名前の行なし', () => {
        expect(renderReportPage({ target: PROFILE, googleClientId: 'c', targetName: null })).not.toContain('class="target-name"');
        expect(renderReportPage({ target: 'https://example.com/x', googleClientId: 'c', targetName: { owner: 'A', title: 'B' } })).not.toContain('class="target-name"');
    });

    it('CSP・Cache-Control: no-store・noindex は名前の有無で変わらない', async () => {
        const KV = makeKV({ 'uname:taro': { uid: 'u1' } });
        const a = (await get(PROFILE)).headers;
        const b = (await get(PROFILE, { KV, DB: makeDB({ profile: { display_name: 'ハヘロ' } }) })).headers;
        expect(b).toEqual(a);
        expect(b['content-security-policy']).toBe(reportPageCsp('https://hub.asayake.org'));
        expect(b['cache-control']).toBe('no-store');
        expect(b['x-robots-tag']).toBe('noindex');
    });

    it('記事の持ち主の行の字の色 (#596f80) は白い箱 (#fff) の上で濃さの比 4.5:1 以上', () => {
        const lum = (hex) => {
            const c = hex.match(/[0-9a-f]{2}/gi).map((h) => parseInt(h, 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
            return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
        };
        const html = renderReportPage({ target: ARTICLE, googleClientId: 'c' });
        const sub = html.match(/--sub:(#[0-9a-f]{6})/i)[1];
        const ratio = (lum('#ffffff') + 0.05) / (lum(sub) + 0.05);
        expect(ratio).toBeGreaterThanOrEqual(4.5);
    });
});
