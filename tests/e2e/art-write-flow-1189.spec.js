// イシュー#1189: 本棚から新しい記事を作る → 題と文章を書く → 引き出しで本を足す → 閉じて開き直す → 読み直す、を最後まで通す。
import { test, expect } from './helpers/test-base.js';
import { bootAppForTest } from './helpers/gate-setup.js';
import { createHubStateForTest, seedHubDataForTest, seedHubLoginForTest, mockHubForTest, waitForHubStartupForTest } from './helpers/gate-hub.js';
import { canvas, addBlock, fillArtTitle, getArtDraft, editArtBlockViaMenu, waitForArtDraft, waitForArtTextFsEditor, waitForArtSheetSettled } from './helpers/art-editor.js';

const ART = 'private/publish/articles.json';
const BOOKS = [1, 2, 3, 4].map((i) => ({ asin: `B00000000${i}`, title: `見本の本${i}`, authors: `著者${i}`, acquiredTime: 1700000000000 + i * 86400000, readStatus: 'READ', productImage: '', source: 'fixture', addedDate: 1700000000000 }));
const TITLE = '雨の日に読みたい本を集めて、ゆっくり選び直した三冊の記録';
const TEXT = 'はじめに、この三冊を選んだ理由を書く。';

for (const w of [1280, 390]) {
    test.describe(`幅 ${w}`, () => {
        test.use({ viewport: { width: w, height: 800 }, hasTouch: w < 600 });
        test('本棚から作った記事に題・文章・本を足し、開き直しても読み直しても同じ', async ({ page }) => {
            const hub = createHubStateForTest();
            seedHubDataForTest(hub);
            const put = (path, d) => { hub.seq += 1; hub.files.set(path, { content: JSON.stringify(d), etag: `"v${hub.seq}"` }); };
            const lib = JSON.parse(hub.files.get('private/library.json').content);
            put('private/library.json', { ...lib, books: BOOKS, metadata: { ...lib.metadata, totalBooks: BOOKS.length } });
            put('private/bookshelves/all.json', { books: BOOKS.map((b) => b.asin) });
            put('private/bookshelves.json', { bookshelves: [{ internalId: 'fixall001', slug: 'all', name: 'すべて', isSpecial: true }, { internalId: 'in-rain', slug: 'rain', name: '雨の棚', parent: 'fixall001' }] });
            put('private/bookshelves/rain.json', { books: [BOOKS[0].asin, BOOKS[1].asin] });
            put(ART, { articles: [] });
            await seedHubLoginForTest(page, hub, { method: 'hub', library: false });
            await mockHubForTest(page, hub);
            await bootAppForTest(page);
            await waitForHubStartupForTest(page);

            // 本棚から作る
            await page.evaluate(() => { location.hash = '#/bookshelf/rain'; });
            await expect(page.locator('#current-bookshelf-title')).toContainText('雨の棚');
            await page.locator('#shelf-more').click();
            await page.locator('#shelf-more-menu [data-act="write"]').click();
            await waitForArtDraft(page);
            await expect(canvas(page).locator('.art-cv-more')).toHaveCount(1);
            const id = (await getArtDraft(page)).id;
            // 題と文章
            await fillArtTitle(page, TITLE);
            await expect(canvas(page).locator('.article > h1')).toHaveText(TITLE);
            await addBlock(page, 'text');
            await waitForArtTextFsEditor(page);
            await page.locator('#art-edit-view .CodeMirror').click();
            await page.keyboard.insertText(TEXT);
            await page.locator('#art-fs-done').click();
            await expect(canvas(page).locator('.article')).toContainText(TEXT);
            // 引き出しで本を足す
            await expect(canvas(page).locator('.art-cv-more')).toHaveCount(2);
            await editArtBlockViaMenu(page, 0);
            await page.locator('.art-fs-block .art-shelf-add').click();
            await waitForArtSheetSettled(page);
            await page.locator('#art-drawer-shelf-btn').click(); // 元の本棚に無い本を、「すべて」から足す
            await page.locator('#art-drawer-shelf-popover [data-shelf-internal="fixall001"]').click();
            await page.locator(`#art-drawer [data-asin="${BOOKS[2].asin}"]`).first().click();
            await expect.poll(async () => (await getArtDraft(page)).blocks[0].items.length).toBe(3);
            await page.locator('#art-sheet-close').click();
            await expect(page.locator('#art-drawer')).not.toHaveClass(/is-open/);
            await page.locator('#art-fs-done').click();
            await expect(page.locator('#art-edit-view')).toHaveAttribute('data-art-mode', 'edit');

            const want = { title: TITLE, types: ['shelf', 'text'], text: TEXT, books: BOOKS.slice(0, 3).map((b) => b.asin).sort() };
            const pick = (a) => a && ({ title: a.title, types: a.blocks.map((b) => b.type), text: a.blocks[1]?.markdown.trim(), books: (a.blocks[0]?.items || []).map((i) => i.asin).sort() });
            const shown = async () => {
                await expect(canvas(page).locator('.article > h1')).toHaveText(TITLE);
                await expect(canvas(page).locator('.article')).toContainText(TEXT);
                await expect(canvas(page).locator('.article')).toContainText('見本の本3');
                expect(pick(await getArtDraft(page))).toEqual(want);
            };
            await shown();
            // 閉じて開き直す
            await page.locator('#art-back').click();
            await expect(page.locator('#art-edit-view')).toBeHidden();
            await expect.poll(() => pick(JSON.parse(hub.files.get(ART).content).articles[0]), { timeout: 20_000 }).toEqual(want);
            await expect(page.locator('#current-bookshelf-title')).toContainText('雨の棚'); // 本棚から書き始めた記事は、その本棚へ帰る
            await page.evaluate(() => { location.hash = '#/publish'; });
            await page.locator(`#art-list .pp-card[data-id="${id}"] .pp-card-art`).click();
            await expect(page.locator('#art-edit-view')).toBeVisible();
            await shown();
            // 読み直す
            await page.reload();
            await waitForHubStartupForTest(page);
            await expect.poll(async () => (await getArtDraft(page))?.id, { timeout: 20_000 }).toBe(id);
            await shown();
            expect(JSON.parse(hub.files.get(ART).content).articles).toHaveLength(1);
        });
    });
}
