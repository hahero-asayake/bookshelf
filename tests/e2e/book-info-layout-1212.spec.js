// イシュー#1212 (設計書24 O-4): 本の情報を編集している間の、欄の形と、節のつまみ。
//   【欄】名前・［編集を終える］［変更］の大きさ・読む形の購入日と ASIN の行は出さない・欄を囲む枠は無い・横にはみ出さない
//   【つまみ】押すと「上へ移動」「下へ移動」。引いても動かせて、その時はメニューを出さない。動かした後は、その節のつまみにフォーカスが在る
import { test, expect } from './helpers/test-base.js';
import { readFileSync } from 'node:fs';

const USERDATA = readFileSync(new URL('../fixtures/fixture-userdata.json', import.meta.url), 'utf-8');
const LIBRARY = readFileSync(new URL('../fixtures/fixture-library.json', import.meta.url), 'utf-8');
const ASIN = 'B000000002';
const START = ['bookshelves', 'short-memo', 'long-memo', 'basic-info'];
const WIDTHS = [[390, 844], [1280, 800]];

const pane = (p) => p.locator('#book-detail-pane');
const grip = (p, id) => pane(p).locator(`.bd-section[data-section="${id}"] .bd-grip`);
const menu = (p) => p.locator('#bd-section-menu');
const item = (p, name) => menu(p).getByRole('menuitem', { name });
const order = (p) => pane(p).locator('.bd-section').evaluateAll((els) => els.map((e) => e.dataset.section));
const savedOrder = (p) => p.evaluate(() => JSON.parse(localStorage.getItem('virtualBookshelf_userData')).settings.detailSectionOrder);
const editing = (p) => expect(pane(p).locator('.bd.editing')).toBeVisible();

async function openBook(page) {
    await page.waitForFunction(() => window.bookshelf && window.bookshelf.userData && (window.bookshelf.books || []).length > 0);
    await page.evaluate(() => window.bookshelf.switchBookshelf('all'));
    await page.locator(`#bookshelf .book-item[data-asin="${ASIN}"]`).first().click();
    await expect(pane(page).locator('.bd-title')).toBeVisible();
}
async function openEdit(page, [width, height]) {
    await page.setViewportSize({ width, height });
    await page.addInitScript(([u, l]) => {
        if (sessionStorage.getItem('seeded')) return;
        sessionStorage.setItem('seeded', '1');
        localStorage.setItem('virtualBookshelf_userData', u); localStorage.setItem('virtualBookshelf_library', l);
        localStorage.setItem('bookshelf_sync', JSON.stringify({ method: 'local' }));
    }, [USERDATA, LIBRARY]);
    await page.goto('index.html');
    await openBook(page);
    await page.locator('#app-detail .edit-mode-btn').click();
    await editing(page);
}
const center = async (loc) => { const b = await loc.boundingBox(); return { x: b.x + b.width / 2, y: b.y + b.height / 2 }; };
/** 目当ての節の下の端まで、つまみを引く */
async function drag(page, from, to, { steps = 8 } = {}) {
    await grip(page, from).scrollIntoViewIfNeeded();
    const a = await center(grip(page, from)); const b = await pane(page).locator(`.bd-section[data-section="${to}"]`).boundingBox();
    await page.mouse.move(a.x, a.y);
    await page.mouse.down();
    await page.mouse.move(b.x + b.width / 2, b.y + b.height - 3, { steps });
    await page.mouse.up();
}

for (const size of WIDTHS) {
    test.describe(`幅${size[0]}`, () => {
        test.beforeEach(async ({ page }) => openEdit(page, size));

        test('欄の名前・大きさ・枠・出さない行', async ({ page }) => {
            await expect(pane(page).locator('.edit-field label')).toHaveText(['タイトル', '著者', '購入日', 'ASIN（Amazonの商品番号）', '表紙とリンクに使う ASIN（任意）']);
            await expect(pane(page).locator('.bd-meta')).toHaveCount(0); // 読む形の購入日・ASIN の行
            for (const input of await pane(page).locator('.edit-field input').all()) await expect(input).not.toHaveAttribute('placeholder', /./);
            const got = await page.evaluate(() => {
                const r = (sel) => { const b = document.querySelector(sel).getBoundingClientRect(); return { x: b.x, y: b.y, w: b.width, h: b.height, right: b.right }; };
                const row = [...document.querySelectorAll('.bd-info-row')].map((e) => [...e.children].map((c) => c.getBoundingClientRect()));
                const box = getComputedStyle(document.querySelector('.bd-meta-edit-inline'));
                const pane = document.getElementById('book-detail-pane');
                return {
                    end: r('#book-detail-hd-act .cancel-edit-btn'), box: [box.borderTopWidth, box.paddingLeft], title: r('.edit-title'), body: r('.bd-section[data-section="basic-info"] .bd-section-body'),
                    rows: row.map(([i, b]) => ({ gap: b.left - i.right, w: b.width, h: b.height, right: b.right })), over: [pane.scrollWidth - pane.clientWidth, document.documentElement.scrollWidth - innerWidth],
                };
            });
            expect(got.end.h).toBe(36); // 幅は字の幅で決まり、書体で変わる (手元の書体で104)。場所は下で［本の情報を編集］と比べる
            expect(got.rows).toHaveLength(2);
            for (const b of got.rows) {
                expect([b.w, b.h]).toEqual([54, 36]);
                expect(Math.abs(b.gap - 8)).toBeLessThan(0.5);
                expect(Math.abs(b.right - got.title.right)).toBeLessThan(0.5); // 右の端は、上の欄とそろう
            }
            expect(got.box).toEqual(['0px', '0px']);
            expect(got.title.x).toBeCloseTo(got.body.x, 1); // 枠の分だけ下がらず、節の字と同じ左の端
            expect(got.over).toEqual([0, 0]);
            await page.locator('#app-detail .cancel-edit-btn').click();
            await expect(pane(page).locator('.bd-meta')).toContainText(ASIN); // 読む形では出る
            const read = await page.locator('#app-detail .edit-mode-btn').boundingBox();
            expect(Math.abs(read.x + read.width - got.end.right), '［編集を終える］は［本の情報を編集］の場所に在る').toBeLessThan(0.5);
            expect([read.y, read.height]).toEqual([got.end.y, got.end.h]);
        });

        test('つまみを押すとメニューが出て、動かすとつまみにフォーカスが戻る。並びは読み直しても残る', async ({ page }) => {
            await pane(page).locator('.edit-original-asin').fill('B0ABC'); // ［変更］を押していない字は、節を動かしても残る
            await grip(page, 'bookshelves').click();
            await expect(grip(page, 'bookshelves')).toHaveAttribute('aria-expanded', 'true');
            await expect(item(page, '上へ移動')).toHaveAttribute('aria-disabled', 'true');
            await item(page, '下へ移動').click();
            await expect(menu(page)).toHaveCount(0);
            await expect(grip(page, 'bookshelves')).toBeFocused();
            await expect(grip(page, 'bookshelves')).toBeInViewport();
            await expect(grip(page, 'bookshelves')).toHaveAttribute('aria-expanded', 'false');
            expect(await order(page)).toEqual(['short-memo', 'bookshelves', 'long-memo', 'basic-info']);

            await grip(page, 'basic-info').click();
            await expect(item(page, '下へ移動')).toHaveAttribute('aria-disabled', 'true');
            await item(page, '下へ移動').click({ force: true }); // 押せない行は、押しても動かない
            expect(await order(page)).toEqual(['short-memo', 'bookshelves', 'long-memo', 'basic-info']);
            await item(page, '上へ移動').click();
            await expect(grip(page, 'basic-info')).toBeFocused();
            await expect(grip(page, 'basic-info')).toBeInViewport();
            const want = ['short-memo', 'bookshelves', 'basic-info', 'long-memo'];
            expect(await order(page)).toEqual(want);
            await expect.poll(() => savedOrder(page)).toEqual(want);
            await expect(pane(page).locator('.edit-original-asin')).toHaveValue('B0ABC');

            await pane(page).locator('.edit-original-asin').fill(ASIN); // 読み直しの確かめを出さない
            await page.reload();
            await openBook(page);
            expect(await order(page)).toEqual(want);
        });

        test('メニューはキーだけで動く。Esc・外側・もう一度つまみは、メニューだけを閉じる', async ({ page }) => {
            const g = grip(page, 'short-memo');
            await g.focus();
            await page.keyboard.press('Enter');
            await expect(item(page, '上へ移動')).toBeFocused();
            await page.keyboard.press('ArrowDown');
            await expect(item(page, '下へ移動')).toBeFocused();
            await page.keyboard.press('ArrowUp');
            await expect(item(page, '上へ移動')).toBeFocused();
            await page.keyboard.press('Escape');
            await expect(menu(page)).toHaveCount(0);
            await expect(g).toBeFocused();
            await editing(page); // 詳細は閉じず、編集の形のまま

            await page.keyboard.press('Enter');
            await expect(item(page, '上へ移動')).toBeFocused();
            await page.keyboard.press('ArrowDown');
            await expect(item(page, '下へ移動')).toBeFocused();
            await page.keyboard.press('Enter');
            await expect(g).toBeFocused();
            expect(await order(page)).toEqual(['bookshelves', 'long-memo', 'short-memo', 'basic-info']);

            await g.click();
            await expect(menu(page)).toBeVisible();
            await g.click();
            await expect(menu(page)).toHaveCount(0);
            await g.click();
            await expect(menu(page)).toBeVisible();
            await page.evaluate(() => new Promise((r) => { setTimeout(r, 0); })); // 外側の押しを聞き始めるのは、開いた次の番から
            await pane(page).locator('.bd-section[data-section="short-memo"] .bd-section-title').click({ position: { x: 80, y: 8 }, force: true });
            await expect(menu(page)).toHaveCount(0);
            await editing(page);
            expect(await order(page)).toEqual(['bookshelves', 'long-memo', 'short-memo', 'basic-info']);
        });

        test('つまみを引くと動き、メニューは出ない。引いた後に押すとメニューが出る', async ({ page }) => {
            await drag(page, 'bookshelves', 'short-memo');
            const want = ['short-memo', 'bookshelves', 'long-memo', 'basic-info'];
            await expect.poll(() => order(page)).toEqual(want);
            await expect(menu(page)).toHaveCount(0);
            await expect(grip(page, 'bookshelves')).toBeFocused();
            expect(await savedOrder(page)).toEqual(want);
            await drag(page, 'bookshelves', 'short-memo', { steps: 1 }); // 1回で大きく引いても、つまみから外れない
            await expect(page.locator('.drag-ghost')).toHaveCount(0);
            await expect(menu(page)).toHaveCount(0);
            await grip(page, 'bookshelves').click();
            await expect(menu(page)).toBeVisible();
        });
    });
}

test('つまみの押せる範囲は、幅390で44角・1280で24角。節の中の物には掛からない', async ({ page }) => {
    for (const [size, want] of [[WIDTHS[0], 44], [WIDTHS[1], 24]]) {
        await page.setViewportSize({ width: size[0], height: size[1] });
        if (size === WIDTHS[0]) await openEdit(page, size);
        for (const id of START) {
            await grip(page, id).evaluate((e) => e.scrollIntoView({ block: 'center' }));
            const got = await grip(page, id).evaluate((g) => {
                const b = g.getBoundingClientRect(); const cx = b.x + b.width / 2; const cy = b.y + b.height / 2;
                const hit = (x, y) => { const e = document.elementFromPoint(x, y); return !!e && g.contains(e); };
                const run = (dx, dy) => { let n = 0; while (n < 60 && hit(cx + dx * (n + 1), cy + dy * (n + 1))) n += 1; return n; };
                const body = g.closest('.bd-section').querySelector('.bd-section-body').getBoundingClientRect();
                return { w: run(-1, 0) + run(1, 0) + 1, h: run(0, -1) + run(0, 1) + 1, into: cy + run(0, 1) - body.top, up: run(0, -1), down: run(0, 1), top: (() => { const e = document.elementFromPoint(cx, cy - run(0, -1) - 1); return e && e.className; })() };
            });
            expect(got.w, `${size[0]} ${id} 横`).toBeGreaterThanOrEqual(want - 1);
            expect(got.h, `${size[0]} ${id} 縦 ${JSON.stringify(got)}`).toBeGreaterThanOrEqual(want - 1);
            expect(got.into, `${size[0]} ${id} 中身への掛かり`).toBeLessThanOrEqual(1);
        }
    }
});
