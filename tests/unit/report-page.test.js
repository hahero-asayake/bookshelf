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
        expect(html).toContain('/report.js?v=2');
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
    it('hubApiOrigin へ /session (ログイン) と /community/report (送信) を fetch する。cookie は使わず sessionStorage にキーを保存する', () => {
        const js = renderReportScript('https://hub.asayake.org');
        expect(js).toContain("fetch('https://hub.asayake.org/session'");
        expect(js).toContain("fetch('https://hub.asayake.org/community/report'");
        expect(js).toContain('sessionStorage.setItem');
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

    it('共通の頭 (サービス名→/top・右のボタン「記事の一覧へ」→/top) と色の名前が出る。CSP は変わらない', async () => {
        for (const t of [ARTICLE, PROFILE, null]) {
            const { html, csp } = await get(t);
            expect(html).toMatch(/<header class="hub-head">[\s\S]*<a class="hub-brand" href="\/top">AsayakeBookshelf<\/a><a class="hub-action" href="\/top">記事の一覧へ<\/a>/);
            expect(html).toContain('--hub-accent: #3d52ff');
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
            const hs = hrefs(html);
            expect(hs.every((h) => h === '/top')).toBe(true);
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

    it('「すでに通報済み」の文は種類で出し分け、送った後に戻る道を出す (report.js)', () => {
        const js = renderReportScript('https://hub.asayake.org');
        expect(js).toContain("article: 'この記事はすでに通報済みです。'");
        expect(js).toContain("profile: 'このプロフィール・本棚はすでに通報済みです。'");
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
