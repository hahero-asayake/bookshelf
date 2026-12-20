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
