// 左の列の「管理」・「＋」・Asayake Reads の行と、本の詳細の本棚の名前 (イシュー#1111・ADR-268 決定1・決定4)。
// PC 1280 とスマホ 390 の両方で流す。見本は tests/fixtures/shelves-detail-tree.json (本20棚・3階層。本001 は 小説・小説/SF 等に所属)。
import { test, expect } from './helpers/test-base.js';
import { waitForAppLoaded } from './helpers/app-misc.js';
import { devices } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const here = dirname(fileURLToPath(import.meta.url));
const read = (f) => readFileSync(join(here, '../fixtures', f), 'utf-8');
const B001 = 'B000000001';

// dropFrom: 本001 を直の中身から抜く本棚の id (子の本棚には残す＝所属本棚の木で、灰の印の「上の階層」の行になる)
async function boot(page, { dropFrom = null } = {}) {
    await page.addInitScript(([userData, library, shelvesJson, drop]) => {
        if (localStorage.getItem('virtualBookshelf_userData')) return; // 読み直しの後も同じ中身のまま
        const ud = JSON.parse(userData), lib = JSON.parse(library), fx = JSON.parse(shelvesJson);
        const a = (n) => 'B0000' + String(n).padStart(5, '0');
        const tmpl = lib.books[0];
        lib.books = [];
        for (let n = 1; n <= fx.bookCount; n++) lib.books.push({ ...tmpl, asin: a(n), title: `見本の本 ${String(n).padStart(3, '0')}`, acquiredTime: 1700000000000 + n * 1000 });
        const all = ud.bookshelves.find((b) => b.isSpecial);
        const proto = ud.bookshelves.find((b) => !b.isSpecial);
        all.books = lib.books.map((b) => b.asin);
        const expand = (s) => { const o = []; for (const [x, y] of (s.ranges || [])) for (let n = x; n <= y; n++) o.push(a(n)); for (const n of (s.extra || [])) o.push(a(n)); return [...new Set(o)]; };
        ud.bookshelves = [all, ...fx.shelves.map((s) => ({ ...proto, id: s.id, internalId: s.internalId, name: s.name, parent: s.parent || all.internalId, books: expand(s).filter((x) => !(s.id === drop && x === a(1))), notes: {}, isSpecial: false }))];
        localStorage.setItem('virtualBookshelf_userData', JSON.stringify(ud));
        localStorage.setItem('virtualBookshelf_library', JSON.stringify(lib));
        localStorage.setItem('bookshelf_sync', JSON.stringify({ method: 'local' })); localStorage.setItem('bookshelf_treeExpanded_v1', JSON.stringify([all.internalId]));
    }, [read('fixture-userdata.json'), read('fixture-library.json'), read('shelves-detail-tree.json'), dropFrom]);
    await page.goto('index.html#/bookshelf/all');
    await waitForAppLoaded(page, { minBooks: 100 });
    await expect(page.locator('#bookshelf .book-item').first()).toBeVisible();
}

const sec = (page) => page.locator('.bd-section[data-section="bookshelves"]').filter({ visible: true }).first();
const row = (page, id) => sec(page).locator(`.bd-tree-row[data-bookshelf-id="${id}"]`);
const openName = (page, id) => row(page, id).locator('.bd-tree-open');

// 押せる範囲の数: 中心から上下左右へ1pxずつ動かし、同じ要素に当たる幅と高さを数える
const hit = (loc) => loc.evaluate((e) => {
    const r = e.getBoundingClientRect(), cx = r.left + r.width / 2, cy = r.top + r.height / 2;
    const own = (x, y) => { const t = document.elementFromPoint(x, y); return !!t && (t === e || e.contains(t)); };
    const run = (dx, dy) => { let n = 0; while (n < 400 && own(cx + dx * (n + 1), cy + dy * (n + 1))) n++; return n; };
    return { w: run(1, 0) + run(-1, 0) + 1, h: run(0, 1) + run(0, -1) + 1 };
});

for (const [label, mobile, use] of [
    ['PC 1280', false, { viewport: { width: 1280, height: 800 } }],
    ['スマホ 390', true, { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, userAgent: devices['iPhone 13'].userAgent }],
]) {
    test.describe(label, () => {
        test.use(use);
        // 本棚が見えている: 左の列の印がその本棚・見える本が実際に押せる所に在る (上に別の面が載っていない)
        const expectShelfShown = async (page, id) => {
            await expect(page.locator('#sidebar-bookshelf-tree .tree-node.is-active')).toHaveAttribute('data-bookshelf-id', id);
            await expect.poll(() => page.locator('#bookshelf .book-item').first().evaluate((e) => {
                const r = e.getBoundingClientRect(), t = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
                return !!t && e.contains(t);
            })).toBe(true);
            if (mobile) await expect(sec(page)).toHaveCount(0);
        };
        const openDetail = async (page) => {
            await page.evaluate((x) => window.bookshelf.showBookDetail(window.bookshelf.books.find((b) => b.asin === x)), B001);
            await expect(sec(page)).toBeVisible();
            await sec(page).scrollIntoViewIfNeeded();
        };
        const press = (loc) => (mobile ? loc.tap() : loc.click());
        const openNav = async (page) => { if (mobile) { await press(page.locator('[data-mobile-nav="shelves"]')); } await expect(page.locator('#sidebar-bookshelf-tree')).toBeInViewport(); };

        test('「管理」で本棚管理が開き、閉じると元の所に戻る', async ({ page }) => {
            await boot(page);
            await openNav(page);
            // 引き出しが滑り終わるまでは中心が別の物に当たるので、そろうまで測り直す
            await expect.poll(async () => { const h = await hit(page.locator('#sidebar-manage-bookshelves')); return h.w >= 24 && h.h >= (mobile ? 36 : 24); }).toBe(true);
            await press(page.locator('#sidebar-manage-bookshelves'));
            await expect(page.locator('#shelves-page')).toHaveClass(/show/);
            if (mobile) await press(page.locator('#shelves-page-back')); else await page.keyboard.press('Escape');
            await expect(page.locator('#shelves-page')).not.toHaveClass(/show/);
        });

        // スマホの「＋」に［本を取り込む］は無い (設定の「蔵書」だけ・#1180)。スマホかどうかは端末で決まる
        const ADD_ROWS = [['shelf', '本棚を追加', '#shelves-page'], ['import', '本を取り込む', '#import-modal'], ['manual', '本を手動で追加', '#add-book-modal']].filter(([act]) => !(mobile && act === 'import'));
        for (const [act, text, modal] of ADD_ROWS) {
            test(`「＋」の「${text}」で、その画面が開く`, async ({ page }) => {
                await boot(page);
                await openNav(page);
                const plus = page.locator('#sidebar-add-bookshelf');
                await expect(plus).toHaveAttribute('aria-expanded', 'false');
                await press(plus);
                const menu = page.locator('#sidebar-add-menu');
                await expect(menu.locator('[role="menuitem"]')).toHaveText(ADD_ROWS.map((r) => r[1]));
                await expect(plus).toHaveAttribute('aria-expanded', 'true');
                const box = await menu.boundingBox();
                expect(box.x).toBeGreaterThanOrEqual(8); expect(box.x + box.width).toBeLessThanOrEqual(use.viewport.width - 8);
                await press(menu.locator(`[data-act="${act}"]`));
                await expect(menu).toHaveCount(0);
                await expect(page.locator(modal)).toHaveClass(/show/);
                await expect(plus).toHaveAttribute('aria-expanded', 'false');
            });
        }

        test('「＋」はもう一度押す・外を押す・Esc で閉じ、何も開かない', async ({ page }) => {
            await boot(page);
            await openNav(page);
            const plus = page.locator('#sidebar-add-bookshelf'), menu = page.locator('#sidebar-add-menu');
            await press(plus); await expect(menu).toBeVisible();
            await press(plus); await expect(menu).toHaveCount(0);
            await press(plus); await expect(menu).toBeVisible();
            await press(page.locator('#sidebar-section-articles .sidebar-section-title')); await expect(menu).toHaveCount(0);
            if (mobile) await expect(page.locator('body')).toHaveClass(/drawer-open/);
            if (!mobile) {
                await press(plus); await expect(menu).toBeVisible();
                await page.keyboard.press('Escape'); await expect(menu).toHaveCount(0);
                await expect(plus).toBeFocused();
            }
            await expect(page.locator('.modal.show')).toHaveCount(0);
        });

        test('Asayake Reads の行は「記事」の下に在り、別のタブで開く', async ({ page }) => {
            await boot(page);
            await openNav(page);
            const link = page.locator('#sidebar-section-articles #sidebar-reads');
            await expect(link).toHaveAttribute('href', 'https://bookshelf.asayake.org/top');
            await expect(link).toHaveAttribute('target', '_blank');
            await expect(link).toHaveAttribute('rel', /noopener/);
            await expect(link.locator('.nav-ext svg')).toBeVisible();
            await page.context().route('https://bookshelf.asayake.org/**', (r) => r.fulfill({ status: 200, contentType: 'text/html', body: '<title>reads</title>' }));
            const [popup] = await Promise.all([page.context().waitForEvent('page'), press(link)]);
            expect(popup.url()).toBe('https://bookshelf.asayake.org/top');
            await expect(page).toHaveURL(/#\/bookshelf\/all$/);
        });

        test('本の詳細で本棚の名前を押すとその本棚が開く (上の階層も)。戻ると同じ本の詳細。開け閉めは矢印だけ', async ({ page }) => {
            await boot(page);
            await page.evaluate((x) => window.bookshelf.showBookDetail(window.bookshelf.books.find((b) => b.asin === x)), B001);
            await expect(sec(page)).toBeVisible();
            await sec(page).scrollIntoViewIfNeeded();
            await expect(row(page, 's07')).toHaveCount(0);
            await press(row(page, 's01').locator('.bd-tree-toggle'));
            await expect(row(page, 's07')).toBeVisible();
            const h = await hit(openName(page, 's01'));
            expect(h.h).toBeGreaterThanOrEqual(24);
            await press(openName(page, 's01'));
            await expect(page).toHaveURL(/#\/bookshelf\/s01$/);
            await expectShelfShown(page, 's01');
            if (!mobile) await expect(sec(page)).toBeVisible(); // パソコンは右の列に詳細を残す
            await page.goBack();
            await expect(page).toHaveURL(new RegExp(`#book/${B001}`));
            await expect(sec(page)).toBeVisible();
            await page.goForward();
            await expect(page).toHaveURL(/#\/bookshelf\/s01$/);
            await expectShelfShown(page, 's01');
        });

        test('名前を押しても開け閉めはしない', async ({ page }) => {
            await boot(page);
            await openDetail(page);
            await expect(row(page, 's07')).toHaveCount(0);
            // 押してから本棚が見えるまでに、下の段の行 (s07) が1度でも出たかを数える (スマホは詳細が閉じるので後からは見えない)
            await page.evaluate(() => {
                window.__kids = 0;
                new MutationObserver(() => { window.__kids += document.querySelectorAll('.bd-tree-row[data-bookshelf-id="s07"]').length; }).observe(document.body, { childList: true, subtree: true });
            });
            await press(openName(page, 's01'));
            await expect(page).toHaveURL(/#\/bookshelf\/s01$/);
            await expectShelfShown(page, 's01');
            expect(await page.evaluate(() => window.__kids)).toBe(0);
        });

        test('本が直には入っていない上の階層の本棚も、名前を押すと開く', async ({ page }) => {
            await boot(page, { dropFrom: 's01' });
            await openDetail(page);
            await expect(row(page, 's01')).toHaveClass(/is-missing/);
            await press(openName(page, 's01'));
            await expect(page).toHaveURL(/#\/bookshelf\/s01$/);
            await expectShelfShown(page, 's01');
        });

        // 直す前のスマホは、URL だけ本棚に変わって本の詳細が上に残り、本棚が見えなかった
        test('本の詳細を開いたまま左の列で本棚を押すと、その本棚が見える', async ({ page }) => {
            await boot(page);
            await openDetail(page);
            await openNav(page);
            await press(page.locator('#sidebar-bookshelf-tree .tree-node[data-bookshelf-id="s01"]').first());
            await expect(page).toHaveURL(/#\/bookshelf\/s01$/);
            await expectShelfShown(page, 's01');
        });

        test('編集中の本棚の名前は押す物にしない', async ({ page }) => {
            await boot(page);
            await page.evaluate((x) => window.bookshelf.showBookDetail(window.bookshelf.books.find((b) => b.asin === x)), B001);
            await press(page.locator('.edit-mode-btn').filter({ visible: true }).first());
            await expect(sec(page).locator('.bd-tree.is-edit')).toHaveCount(1);
            await expect(sec(page).locator('.bd-tree-open')).toHaveCount(0);
            await sec(page).scrollIntoViewIfNeeded();
        });
    });
}

test.describe('キーだけで', () => {
    test.use({ viewport: { width: 1280, height: 800 } });
    test('「＋」は Enter で開き ↓ で選ぶ。小窓を閉じると「＋」へ戻る', async ({ page }) => {
        await boot(page);
        await page.locator('#sidebar-manage-bookshelves').focus();
        await page.keyboard.press('Tab');
        await expect(page.locator('#sidebar-add-bookshelf')).toBeFocused();
        await page.keyboard.press('Enter');
        const menu = page.locator('#sidebar-add-menu');
        await expect(menu.locator('[data-act="shelf"]')).toBeFocused();
        await page.keyboard.press('ArrowDown');
        await expect(menu.locator('[data-act="import"]')).toBeFocused();
        await page.keyboard.press('ArrowDown');
        await page.keyboard.press('Enter');
        await expect(page.locator('#add-book-modal')).toHaveClass(/show/);
        await page.keyboard.press('Escape');
        await expect(page.locator('#add-book-modal')).not.toHaveClass(/show/);
        await expect(page.locator('#sidebar-add-bookshelf')).toBeFocused();
    });

    test('本棚の名前は Tab で止まり Enter で開く。次は本の一覧から続けられる', async ({ page }) => {
        await boot(page);
        await page.evaluate((x) => window.bookshelf.showBookDetail(window.bookshelf.books.find((b) => b.asin === x)), B001);
        await openName(page, 's01').focus();
        await page.keyboard.press('Tab');
        await expect(row(page, 's01').locator('.bd-tree-toggle')).toBeFocused();
        await page.keyboard.press('Shift+Tab');
        await page.keyboard.press('Enter');
        await expect(page).toHaveURL(/#\/bookshelf\/s01$/);
        await expect.poll(() => page.evaluate(() => !!document.activeElement?.closest('#bookshelf'))).toBe(true);
    });
});
