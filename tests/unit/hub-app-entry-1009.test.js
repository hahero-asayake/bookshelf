// 読む場 (Asayake Reads) からアプリ (AsayakeBookshelf) への入口 (イシュー#1009・ハヘロ決裁 2026-12-20 案B)。
// - 入口の行は hub-chrome.js の部品1つ (行き先と字は頭のボタン HUB_ACTION_WRITE と同じ)・script 無し
// - 読む場が組むページの頭の右は全部「記事を書く」(/like?a=・/report も /top と揃える)
// - 入口の行は利用者のページの記事の並びの下に1つ (/top・/about・/about/writing・/me には置かない＝案B)
// - ルート / は /top へ 301 (②の決め1)
import { describe, it, expect } from 'vitest';
import worker from '../../cf-worker/bookshelf-cdn.js';
import { HUB_ACTION_WRITE, HUB_APP_NAME, HUB_APP_ENTRY_DESC, HUB_APP_ENTRY_CSS, hubAppEntryHtml } from '../../cf-worker/hub-chrome.js';
import { renderUserPage } from '../../cf-worker/user-page.js';
import { renderLikePage } from '../../cf-worker/like-page.js';
import { renderReportPage } from '../../cf-worker/report-page.js';
import { renderAboutPage, renderWritingPage } from '../../cf-worker/about-page.js';
import { renderMePage } from '../../cf-worker/me-page.js';

const count = (s, sub) => s.split(sub).length - 1;
const entryCount = (html) => count(html, '<aside class="rd-entry"');
const headOf = (html) => html.slice(html.indexOf('<header class="hub-head">'), html.indexOf('</header>') + 9);
const WRITE_BTN = `<a class="hub-action" href="${HUB_ACTION_WRITE.href}">${HUB_ACTION_WRITE.label}</a>`;
const bodyOf = async (r) => (r instanceof Response ? r.text() : r);

describe('入口の行の部品 (hubAppEntryHtml)', () => {
    it('題・説明・ボタンを出し、ボタンの行き先と字は HUB_ACTION_WRITE', () => {
        const h = hubAppEntryHtml();
        expect(h).toBe(`<aside class="rd-entry" aria-label="${HUB_APP_NAME} の案内"><div class="rd-entry-tx"><p class="rd-entry-t">${HUB_APP_NAME}</p><p class="rd-entry-d">${HUB_APP_ENTRY_DESC}</p></div><a class="rd-entry-a" href="${HUB_ACTION_WRITE.href}">${HUB_ACTION_WRITE.label}</a></aside>`);
        expect(HUB_APP_NAME).toBe('AsayakeBookshelf');
        expect(HUB_ACTION_WRITE.href).toBe('https://asayake.org/bookshelf/');
        expect(HUB_ACTION_WRITE.label).toBe('記事を書く');
    });

    it('script も on* の属性も持たない (利用者のページの CSP は script を走らせない)', () => {
        const h = hubAppEntryHtml();
        expect(h).not.toMatch(/<script/i);
        expect(h).not.toMatch(/\son[a-z]+=/i);
        expect(h).not.toContain('ハブ');
    });

    it('CSS は読む場の色の名前 (--hub-*) から --e-* に写す・押す物は 44px', () => {
        expect(HUB_APP_ENTRY_CSS).toContain('--e-line: var(--hub-line)');
        expect(HUB_APP_ENTRY_CSS).toContain('--e-fg: var(--hub-fg)');
        expect(HUB_APP_ENTRY_CSS).toMatch(/\.rd-entry-a \{[^}]*min-height: 44px/);
    });
});

describe('利用者のページ (案B: 記事の並びの下に1つ)', () => {
    const articles = [
        { public_id: 'p1xxxxxxxx', title: '一本目', published_at: Date.UTC(2026, 11, 1), modified_at: Date.UTC(2026, 11, 1) },
        { public_id: 'p2xxxxxxxx', title: '二本目', published_at: Date.UTC(2026, 11, 2), modified_at: Date.UTC(2026, 11, 2) }
    ];
    const liked = { articles: [], next: null, total: 0 };

    it('入口の行が1つ、記事の並びの下・「スキした記事」の上に出る。頭は「記事を書く」', () => {
        const html = renderUserPage({ username: 'alice', profile: { name: 'アリス' }, articles, liked });
        expect(entryCount(html)).toBe(1);
        const iList = html.lastIndexOf('</ul>', html.indexOf('<aside class="rd-entry"'));
        expect(iList).toBeGreaterThan(html.indexOf('<ul class="list">'));
        expect(html.indexOf('<aside class="rd-entry"')).toBeLessThan(html.indexOf('id="liked"'));
        expect(headOf(html)).toContain(WRITE_BTN);
        expect(html).toContain('.rd-entry {');
    });

    it('記事0本の人のページにも1つ出る', () => {
        const html = renderUserPage({ username: 'bob', profile: { name: 'ボブ' }, articles: [], liked });
        expect(entryCount(html)).toBe(1);
    });

    it('script は増えていない (ログインの入口が無ければ JSON-LD の1本だけ)', () => {
        const html = renderUserPage({ username: 'alice', profile: { name: 'アリス' }, articles, liked });
        expect(count(html, '<script')).toBe(1);
        expect(html).toContain('<script type="application/ld+json">');
    });
});

describe('読む場が組む他のページ (頭は /top と同じ「記事を書く」・入口の行は置かない)', () => {
    const conf = { googleClientId: 'cid.apps.googleusercontent.com', hubApiOrigin: 'https://hub.asayake.org' };
    const pages = {
        '/like?a=': () => renderLikePage({ a: 'alice/AAAAAAAAA1', ...conf }),
        '/report': () => renderReportPage({ target: 'https://bookshelf.asayake.org/alice/', ...conf }),
        '/about': () => renderAboutPage(new URL('https://bookshelf.asayake.org/about')),
        '/about/writing': () => renderWritingPage(new URL('https://bookshelf.asayake.org/about/writing')),
        '/me': () => renderMePage(conf)
    };
    for (const [name, fn] of Object.entries(pages)) {
        it(`${name}: 頭の右は「記事を書く」→アプリ・「記事の一覧へ」は出ない・入口の行は0`, async () => {
            const html = await bodyOf(await fn());
            expect(headOf(html)).toContain(WRITE_BTN);
            expect(headOf(html)).not.toContain('記事の一覧へ');
            expect(entryCount(html)).toBe(0);
        });
    }
});

describe('ルート / (②の決め1)', () => {
    it('/ は /top へ 301 (HEAD も同じ)', async () => {
        for (const method of ['GET', 'HEAD']) {
            const res = await worker.fetch(new Request('https://bookshelf.asayake.org/', { method }), {}, {});
            expect(res.status).toBe(301);
            expect(res.headers.get('Location')).toBe('https://bookshelf.asayake.org/top');
        }
    });

    it('/?x=1 もクエリを持ち越さず /top へ', async () => {
        const res = await worker.fetch(new Request('https://bookshelf.asayake.org/?x=1'), {}, {});
        expect(res.status).toBe(301);
        expect(res.headers.get('Location')).toBe('https://bookshelf.asayake.org/top');
    });
});

describe('記事のページ (cdn が配る時に足す・案B)', async () => {
    const { withAppEntry, appEntryEtag, APP_ENTRY_HTML, READS_BAND_HTML } = await import('../../cf-worker/article-band.js');
    const ART = '<!doctype html><html><head></head><body><article class="article"><h1>t</h1></article>\n<footer class="pub-footer"><p>© a</p></footer></body></html>';

    it('帯の右に「記事を書く」(行き先と字は HUB_ACTION_WRITE)・script 無し', () => {
        expect(READS_BAND_HTML).toContain(`<a class="pp-band-write" href="${HUB_ACTION_WRITE.href}"`);
        expect(READS_BAND_HTML).toContain(`>${HUB_ACTION_WRITE.label}</a>`);
        expect(READS_BAND_HTML).not.toMatch(/<script|\son[a-z]+=/i);
    });

    it('入口の行は </article> の直前に1回・足元はそのまま・2回目は素通し', () => {
        const out = withAppEntry(ART);
        expect(count(out, '<aside class="rd-entry"')).toBe(1);
        expect(out).toContain(`${APP_ENTRY_HTML}</article>\n<footer class="pub-footer"><p>© a</p></footer>`);
        expect(withAppEntry(out)).toBe(out);
        expect(APP_ENTRY_HTML).toContain(`href="${HUB_ACTION_WRITE.href}"`);
        expect(APP_ENTRY_HTML).toContain(HUB_APP_NAME);
        expect(APP_ENTRY_HTML).toContain(HUB_APP_ENTRY_DESC);
        expect(APP_ENTRY_HTML).not.toMatch(/<script|\son[a-z]+=/i);
    });

    it('当てる所が無い・2つある記事には足さない。ETag に .ae1', () => {
        const none = '<html><body><p>x</p></body></html>';
        expect(withAppEntry(none)).toBe(none);
        const two = ART.replace('</body>', '<article></article><footer class="pub-footer"></footer></body>');
        expect(withAppEntry(two)).toBe(two);
        expect(appEntryEtag('"e1.rb2"')).toBe('"e1.rb2.ae1"');
        expect(appEntryEtag('W/"e1"')).toBe('W/"e1.ae1"');
    });
});

describe('404 (問2「直す」・cdn の fetch を通す)', () => {
    const KV = { async get() { return null; } };
    const env = { KV };
    globalThis.caches = globalThis.caches || { default: { async match() { return null; }, async put() {} } };

    for (const path of ['/nobody/', '/nobody/AAAAAAAAA1/', '/admin']) {
        it(`${path}: 読む場の頭と「新着の記事へ」・404・noindex・script 無し`, async () => {
            const res = await worker.fetch(new Request(`https://bookshelf.asayake.org${path}`), env, {});
            expect(res.status).toBe(404);
            expect(res.headers.get('X-Robots-Tag')).toBe('noindex');
            expect(res.headers.get('Content-Type')).toContain('text/html');
            const html = await res.text();
            expect(headOf(html)).toContain(WRITE_BTN);
            expect(html).toContain('<h1 class="nf-title">ページが見つかりません</h1>');
            expect(html).toContain('<a class="nf-link" href="/top">新着の記事へ ›</a>');
            expect(html).not.toMatch(/<script/i);
        });
    }

    it('HEAD は本文なしの 404', async () => {
        const res = await worker.fetch(new Request('https://bookshelf.asayake.org/nobody/', { method: 'HEAD' }), env, {});
        expect(res.status).toBe(404);
        expect(await res.text()).toBe('');
    });
});
