// ★は1つ 24×24 の範囲で押せ、隣の★にも表紙の端にも切られない (イシュー#1215)。
// 表紙に重ねる・下に出す・乗せた時だけ、の3つの設定 × 表紙の大中小 × 両幅と、リスト・本の詳細で、四隅と真ん中に当たる物を見る。
import { test, expect } from './helpers/test-base.js';
import { readFileSync } from 'node:fs';

const USERDATA = JSON.parse(readFileSync(new URL('../fixtures/fixture-userdata.json', import.meta.url), 'utf-8'));
const LIBRARY = readFileSync(new URL('../fixtures/fixture-library.json', import.meta.url), 'utf-8');
const A = 'B000000002'; // 2冊目＝左右に隣の表紙が在る
USERDATA.notes[A] = { rating: 3, ratedAt: '2026-05-05T03:00:00.000Z', memo: 'ひとこと' };
const MODES = { 重ねる: { starVisibility: 'always', starOverlay: true }, 下に出す: { starVisibility: 'always', starOverlay: false }, 乗せた時だけ: { starVisibility: 'hover', starOverlay: true } };

// ★5つの大きさと、四隅 (2px 内側) と真ん中に当たる★の番号。箱の場所が小数なので、当たりの境は画素の丸めで最大1px ずれる
const hits = (loc) => loc.evaluate((root) => [...root.querySelectorAll('.star')].map((s) => {
    const r = s.getBoundingClientRect();
    const at = [[r.left + 2, r.top + 2], [r.right - 2, r.top + 2], [r.left + 2, r.bottom - 2], [r.right - 2, r.bottom - 2], [r.left + r.width / 2, r.top + r.height / 2]];
    return { w: Math.round(r.width * 10) / 10, h: Math.round(r.height * 10) / 10, hit: at.map(([x, y]) => { const e = document.elementFromPoint(x, y)?.closest('.star'); return e && root.contains(e) ? e.dataset.rating : null; }) };
}));
const WANT = [1, 2, 3, 4, 5].map((n) => ({ w: 24, h: 24, hit: Array(5).fill(String(n)) }));

async function boot(page, settings) {
    const u = structuredClone(USERDATA);
    Object.assign(u.settings, settings);
    await page.addInitScript(([ud, l]) => {
        localStorage.setItem('virtualBookshelf_userData', ud);
        localStorage.setItem('virtualBookshelf_library', l);
        localStorage.setItem('bookshelf_sync', JSON.stringify({ method: 'local' }));
    }, [JSON.stringify(u), LIBRARY]);
    await page.goto('index.html');
    await page.waitForFunction(() => window.bookshelf && window.bookshelf.userData && (window.bookshelf.books || []).length > 0);
    await page.evaluate((s) => { Object.assign(window.bookshelf.userData.settings, s); window.bookshelf.switchBookshelf('all'); }, settings);
}

for (const [width, height] of [[390, 844], [1280, 800]]) {
    test.describe(`幅${width}`, () => {
        test.use({ viewport: { width, height } });

        for (const [name, mode] of Object.entries(MODES)) {
            test(`本棚の表紙 (${name}): 大中小とも 24×24 で押せる`, async ({ page }) => {
                await boot(page, mode);
                const card = page.locator(`#bookshelf .book-item[data-asin="${A}"]`);
                for (const size of ['small', 'medium', 'large']) {
                    await page.evaluate((s) => { const b = document.getElementById('bookshelf'); b.classList.remove('size-small', 'size-medium', 'size-large'); b.classList.add(`size-${s}`); }, size);
                    await card.scrollIntoViewIfNeeded();
                    await card.hover();
                    await expect.poll(() => hits(card.locator('.star-rating')), `表紙 ${size}`).toEqual(WANT);
                }
            });
        }

        test('リストの行に乗せた時の帯は、ひとことが長くても題に重ならず、★は 24×24 で押せる', async ({ page, isMobile }) => {
            test.skip(isMobile, '指の端末には「乗せる」が無く、この帯は出ない (★とひとことは始めから出る)');
            await boot(page, { starVisibility: 'hover', memoVisibility: 'hover' });
            await page.evaluate((a) => { const b = window.bookshelf; b.userData.notes[a].memo = '長いひとこと。'.repeat(30); b.setView('list'); }, A);
            const card = page.locator(`#bookshelf .book-item[data-asin="${A}"]`);
            await card.hover();
            await expect.poll(() => hits(card.locator('.star-rating'))).toEqual(WANT);
            const gap = await card.evaluate((e) => e.querySelector('.card-hover-pop').getBoundingClientRect().top - e.querySelector('.book-title').getBoundingClientRect().bottom);
            expect(gap).toBeGreaterThanOrEqual(-1);
        });

        test('リストの行と、本の詳細 (重ねる・下に出す): 24×24 で押せる', async ({ page }) => {
            await boot(page, { ...MODES.下に出す, defaultView: 'list' });
            await page.evaluate(() => window.bookshelf.setView?.('list'));
            const card = page.locator(`#bookshelf .book-item[data-asin="${A}"]`);
            await expect(page.locator('#bookshelf')).toHaveClass(/view-list/);
            await expect.poll(() => hits(card.locator('.star-rating'))).toEqual(WANT);
            for (const starOverlay of [false, true]) {
                await page.evaluate(([a, on]) => { const b = window.bookshelf; b.userData.settings.starOverlay = on; b.closeModal(); b.showBookDetail(b.books.find((x) => x.asin === a)); }, [A, starOverlay]);
                const stars = page.locator('#book-detail-pane .star-rating');
                await stars.scrollIntoViewIfNeeded();
                await stars.locator('.star').nth(2).hover(); // 乗せても、押せる範囲は広がらない
                await expect.poll(() => hits(stars), `詳細 重ねる=${starOverlay}`).toEqual(WANT);
            }
        });
    });
}
