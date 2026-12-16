// @vitest-environment node
// 利用者のページ (イシュー#963) と /top で共用する部品の切り出し (step1)。
// /top の札・札の CSS・足のリンクを export したが、/top の出力は今のまま (切り出しの前後の全文比較は step1 で実施済み)。
// ここでは経路 (bookshelf-cdn の fetch で /top を組む) を通して、/top が export した部品そのものを使っている事を確かめる。
import { describe, it, expect, beforeEach, vi } from 'vitest';
import worker from '../../cf-worker/bookshelf-cdn.js';
import { cardHtml, TOP_CARD_CSS, TOP_CARD_WIDE_CSS, FOOTER_LINKS } from '../../cf-worker/top-page.js';
import { renderAboutPage } from '../../cf-worker/about-page.js';
import { avatarHtml, initialOf, colorIndexOf } from '../../cf-worker/profile-part.js';
import { makeSqliteD1 } from './helpers/sqlite-d1.js';

let env, DB;
const ROW = {
    url: 'https://bookshelf.asayake.org/alice/a1xxxxxxxx/', title: '記事<1>', description: '説明 & "引用"',
    cover_url: 'https://bookshelf.asayake.org/alice/a1xxxxxxxx/og.png', tags: 'SF,技術書'
};

beforeEach(() => {
    DB = makeSqliteD1();
    env = { DB };
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    DB._db.prepare(`INSERT INTO sites (id, uid, url, title, description, cover_url, tags, created_at, updated_at, public_id) VALUES (?,?,?,?,?,?,?,?,?,?)`)
        .run('a1', 'ualice', ROW.url, ROW.title, ROW.description, ROW.cover_url, ROW.tags, 1, 1, 'a1xxxxxxxx');
    for (const t of ROW.tags.split(',')) DB._db.prepare(`INSERT INTO site_tags (site_id, tag) VALUES (?,?)`).run('a1', t);
});
const top = async () => (await worker.fetch(new Request('https://bookshelf.asayake.org/top'), env, { waitUntil() {} })).text();

describe('/top の札と CSS は export した物を使う', () => {
    it('/top の札は cardHtml(行) の既定 (書いた人の行あり・日付なし) と1字も違わない', async () => {
        const html = await top();
        expect(html).toContain(cardHtml(ROW));
        expect(cardHtml(ROW)).toContain('<p class="author">');
        expect(cardHtml(ROW)).not.toContain('class="date"');
    });
    it('札の CSS (TOP_CARD_CSS・900px 以上の TOP_CARD_WIDE_CSS) が /top の <style> にそのまま入る', async () => {
        const html = await top();
        expect(html).toContain(`\n  ${TOP_CARD_CSS}\n`);
        expect(html).toContain(`@media (min-width: 900px) {`);
        expect(html).toContain(`\n    ${TOP_CARD_WIDE_CSS}\n  }`);
        expect(TOP_CARD_CSS).toMatch(/^\.list \{/);
        expect(TOP_CARD_WIDE_CSS).toMatch(/^\.card \{ grid-template-columns: minmax\(0, 1fr\) 184px/);
    });
    it('足のリンクは FOOTER_LINKS の並び (紹介ページは「このサイトについて」を除いた同じ行き先)', async () => {
        const html = await top();
        const about = await renderAboutPage(new URL('https://bookshelf.asayake.org/about')).text();
        for (const [t, h] of FOOTER_LINKS) {
            expect(html).toContain(`<a href="${h}">${t}</a>`);
            if (h !== '/about') expect(about).toContain(`<a href="${h}">${t}</a>`);
        }
    });
});

describe('利用者のページ向けの札の形 (prof-D＝書いた人は出さず公開日だけ)', () => {
    it('author:false で書いた人の行を出さない・dateText はエスケープして .date の行に出す', () => {
        const h = cardHtml(ROW, { author: false, dateText: '2026年12月17日<b>' });
        expect(h).not.toContain('class="author"');
        expect(h).toContain('<p class="date">2026年12月17日&lt;b&gt;</p>');
        expect(h).toContain('<h2><a href="https://bookshelf.asayake.org/alice/a1xxxxxxxx/">記事&lt;1&gt;</a></h2>');
        expect(h).toContain('<a class="tag" href="/top?tag=SF">#SF</a>');
    });
});

describe('profile-part のアイコンの部品の export', () => {
    it('avatarHtml は版があれば絵・無ければ頭文字と色 (中身は記事の箱と同じ)', () => {
        expect(avatarHtml('アリス', '0a1b2c3d', 'x', 28)).toBe('<img class="x" src="../avatar-0a1b2c3d.png" width="28" height="28" alt="">');
        expect(avatarHtml('alice', '', 'x', 28)).toBe(`<span class="x pp-c${colorIndexOf('alice')}" aria-hidden="true">A</span>`);
        expect(initialOf('')).toBe('?');
        expect(colorIndexOf('alice')).toBeGreaterThanOrEqual(0);
        expect(colorIndexOf('alice')).toBeLessThan(6);
    });
});
