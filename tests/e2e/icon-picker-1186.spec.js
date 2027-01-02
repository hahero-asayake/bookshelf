// イシュー#1186 (ADR-278): アイコンを選ぶ画面の字・幅・「見本に出る絵が下の並びにも出る」。本棚管理の編集の欄から開く道で、
// 幅390と1280を確かめる。画面の操作だけで書き、結果は画面と端末の控え (localStorage) で見る。
import { test, expect } from './helpers/test-base.js';
import { readFileSync } from 'node:fs';
import { waitForAppLoaded } from './helpers/app-misc.js';

const read = (f) => readFileSync(new URL(`../fixtures/${f}`, import.meta.url), 'utf8');
const B = [1, 2, 3, 4, 5].map((i) => `B00000000${i}`);

for (const width of [1280, 390]) {
    const phone = width < 901;
    test.describe(`アイコンを選ぶ画面 幅${width}`, () => {
        test.use({ viewport: { width, height: 844 }, hasTouch: phone });

        const win = (page) => page.locator('#icon-picker-modal');
        const input = (page) => page.locator('#icon-picker-lucide-input');
        const grid = (page) => page.locator('#icon-picker-grid');
        const cell = (page, name) => grid(page).locator(`.icon-picker-cell[data-icon-value="${name}"]`);
        const use = (page) => page.locator('#icon-picker-lucide-use');
        const preview = (page) => page.locator('#icon-picker-lucide-preview');
        const inX = (page) => win(page).locator('.clear-field button');
        const none = (page) => grid(page).getByRole('button', { name: '検索の語を消去' });
        const editor = (page) => page.locator('#shelves-page .shelf-editor');
        const savedIcon = (page) => page.evaluate(() => JSON.parse(localStorage.getItem('virtualBookshelf_userData')).bookshelves.find((s) => s.id === 'sf').iconName);
        const shownIcon = (page) => page.locator('#shelves-page .shelf-row').filter({ has: page.locator('.shelf-name b:text-is("SF")') }).locator('.bs-icon-frame, .bsr-icon, .shelf-icon').first().innerHTML();
        const sideways = (page) => page.evaluate(() => {
            const c = document.querySelector('#icon-picker-modal .modal-content');
            return Math.max(document.documentElement.scrollWidth - innerWidth, c.scrollWidth - c.clientWidth);
        });

        async function start(page, { icon = 'library' } = {}) {
            const ud = JSON.parse(read('fixture-userdata.json'));
            ud.bookshelves = [ud.bookshelves[0], { id: 'sf', internalId: 'sfiid', name: 'SF', iconName: icon, description: '', parent: 'fixall001', books: [B[1]], notes: {}, isSpecial: false }];
            ud.bookOrder = { all: B };
            await page.addInitScript(([u, l]) => {
                if (sessionStorage.getItem('s1186')) return;
                sessionStorage.setItem('s1186', '1');
                localStorage.setItem('virtualBookshelf_userData', u);
                localStorage.setItem('virtualBookshelf_library', l);
                localStorage.setItem('bookshelf_sync', JSON.stringify({ method: 'local', methodChosen: true }));
            }, [JSON.stringify(ud), read('fixture-library.json')]);
            await page.goto('index.html#/home');
            await waitForAppLoaded(page);
            if (phone) await page.locator('[data-mobile-nav="shelves"]').click();
            await page.locator('#sidebar-manage-bookshelves').click();
            await page.locator('#shelves-page .shelf-row .shelf-name').filter({ has: page.locator('b:text-is("SF")') }).click();
            await expect(editor(page)).toBeVisible();
            await openPicker(page);
        }
        async function openPicker(page) {
            await page.locator('#bookshelf-icon-trigger').click();
            await expect(win(page)).toHaveClass(/show/);
            await expect(input(page)).toBeFocused();
        }
        async function reopenApp(page) {
            await page.reload();
            await waitForAppLoaded(page);
            await expect(editor(page)).toBeVisible();
        }

        test('開いた所の字と幅。「Lucide」「CDN」「デフォルト」が無く、横にはみ出さない', async ({ page }) => {
            await start(page);
            await expect(win(page).getByRole('tab')).toHaveText(['アイコン', '文字アイコン']);
            await expect(input(page)).toHaveAttribute('placeholder', '英語の名前');
            await expect(use(page)).toHaveText('選択');
            await expect(use(page)).toBeDisabled();
            await expect(win(page).getByText('名前は英語で検索します（例: book）。')).toBeVisible();
            await expect(win(page).getByRole('button', { name: '標準のアイコンに戻す' })).toBeVisible();
            await expect(inX(page)).toBeHidden();
            await expect(cell(page, 'book')).toBeVisible();
            const words = () => win(page).evaluate((m) => m.textContent + [...m.querySelectorAll('*')].flatMap((e) => ['placeholder', 'title', 'aria-label'].map((a) => e.getAttribute(a) || '')).join(' '));
            expect(await words()).not.toMatch(/Lucide|CDN|デフォルト|使う/);
            expect(await sideways(page)).toBeLessThanOrEqual(0);
            await win(page).getByRole('tab', { name: '文字アイコン' }).click();
            await expect(page.locator('#icon-picker-text-use')).toHaveText('選択');
            await page.locator('#icon-picker-text-input').fill('本');
            await expect(page.locator('#icon-picker-text-use')).toBeEnabled();
            expect(await sideways(page)).toBeLessThanOrEqual(0);
        });

        test('「book」: 見本と下の並びに絵が出て、［選択］で替わる。読み直しても同じ', async ({ page }) => {
            await start(page);
            const before = await shownIcon(page);
            await input(page).fill('book');
            await expect(use(page)).toBeEnabled();
            await expect(preview(page)).toHaveText('book');
            await expect(preview(page).locator('svg')).toBeVisible();
            await expect(cell(page, 'book').locator('svg')).toBeVisible();
            await expect(grid(page).locator('.icon-picker-cell[data-icon-value="book"]')).toHaveCount(1);
            const [i, u, x] = await Promise.all([input(page), use(page), inX(page)].map((l) => l.boundingBox()));
            if (phone) {
                expect(Math.abs(i.x - 16), '欄の左').toBeLessThanOrEqual(1);
                expect(Math.abs(i.x + i.width - 257), '欄の右').toBeLessThanOrEqual(1);
                expect(Math.abs(u.x - 313), '［選択］の左').toBeLessThanOrEqual(1);
                expect(Math.abs(u.x + u.width - 374), '［選択］の右').toBeLessThanOrEqual(1);
            }
            expect(Math.abs(i.height - 36), '欄の高さ').toBeLessThanOrEqual(1);
            expect(x.x + x.width, '× は欄の中').toBeLessThanOrEqual(i.x + i.width);
            expect(await sideways(page)).toBeLessThanOrEqual(0);
            await use(page).click();
            await expect(win(page)).not.toHaveClass(/show/);
            await expect.poll(() => savedIcon(page)).toBe('book');
            const after = await shownIcon(page);
            expect(after).not.toBe(before);
            await reopenApp(page);
            expect(await savedIcon(page)).toBe('book');
            await expect.poll(() => shownIcon(page)).toBe(after);
        });

        test('「ship」: おすすめに無い絵も下の並びに1個だけ出て、「該当なし」は一度も出ない。押すと替わる', async ({ page }) => {
            await start(page);
            await grid(page).evaluate((g) => {
                window.__gridTexts = [];
                new MutationObserver(() => window.__gridTexts.push(g.textContent)).observe(g, { childList: true, subtree: true, characterData: true });
            });
            await input(page).fill('ship');
            await expect(cell(page, 'ship').locator('svg')).toBeVisible();
            await expect(grid(page).locator('.icon-picker-cell')).toHaveCount(1);
            await expect(preview(page)).toHaveText('ship');
            expect((await page.evaluate(() => window.__gridTexts)).filter((t) => t.includes('該当なし'))).toEqual([]);
            await cell(page, 'ship').click();
            await expect(win(page)).not.toHaveClass(/show/);
            await expect.poll(() => savedIcon(page)).toBe('ship');
        });

        test('1字ずつ打つ間、下の並びが空にならない（「ship」と、当たらない「zzzz」）', async ({ page }) => {
            await start(page);
            await grid(page).evaluate((g) => {
                window.__empty = 0;
                new MutationObserver(() => { if (!g.children.length) window.__empty++; }).observe(g, { childList: true });
            });
            await input(page).pressSequentially('ship', { delay: 60 });
            await expect(cell(page, 'ship')).toBeVisible();
            await expect(grid(page).locator('.icon-picker-cell')).toHaveCount(1);
            await input(page).fill('');
            await input(page).pressSequentially('zzzz', { delay: 60 });
            await expect(none(page)).toBeVisible();
            await expect(grid(page).locator('.icon-picker-cell')).toHaveCount(0);
            expect(await page.evaluate(() => window.__empty)).toBe(0);
        });

        for (const word of ['zzzz', '船']) {
            test(`「${word}」: 「該当なし」と［検索の語を消去］が出て、押すと初めの並びに戻る`, async ({ page }) => {
                await start(page);
                const first = await grid(page).innerText();
                await input(page).fill(word);
                await expect(grid(page).getByText('該当なし')).toBeVisible();
                await expect(preview(page)).toHaveText('');
                await expect(use(page)).toBeDisabled();
                await none(page).click();
                await expect(input(page)).toHaveValue('');
                await expect(input(page)).toBeFocused();
                expect(await grid(page).innerText()).toBe(first);
                await expect(none(page)).toHaveCount(0);
            });
        }

        test('欄の ×: 字が入っている間だけ出て、押すと空になり、見本と並びも初めに戻る', async ({ page }) => {
            await start(page);
            const first = await grid(page).innerText();
            await expect(inX(page)).toBeHidden();
            await input(page).fill('book');
            await expect(use(page)).toBeEnabled();
            await expect(inX(page)).toHaveAccessibleName('検索の語を消去');
            await inX(page).click();
            await expect(input(page)).toHaveValue('');
            await expect(input(page)).toBeFocused();
            await expect(inX(page)).toBeHidden();
            await expect(preview(page)).toHaveText('');
            await expect(use(page)).toBeDisabled();
            expect(await grid(page).innerText()).toBe(first);
        });

        test('絵を読んでいる途中で × を押す・閉じて開き直す: 遅れて届いた絵は出ない', async ({ page }) => {
            let release; const held = new Promise((r) => { release = r; }); let asked = 0;
            await page.route('**/lucide/ship.svg', async (route) => { asked++; await held; await route.continue(); });
            await start(page);
            await input(page).fill('ship');
            await expect.poll(() => asked).toBe(1);
            await expect(cell(page, 'ship')).toHaveCount(0);
            await expect(grid(page).getByText('該当なし')).toHaveCount(0);
            await inX(page).click();
            await page.locator('#icon-picker-cancel').click();
            await openPicker(page);
            const got = page.waitForResponse('**/lucide/ship.svg');
            release();
            await (await got).finished();
            await input(page).fill('zzzz'); // 次の確かめが終わるまで待つ = 前の絵が届いた後
            await expect(grid(page).getByText('該当なし')).toBeVisible();
            await expect(preview(page)).toHaveText('');
            await expect(use(page)).toBeDisabled();
        });

        test('［標準のアイコンに戻す］: 本棚の標準のアイコンに戻る。読み直しても同じ', async ({ page }) => {
            await start(page, { icon: 'rocket' });
            await win(page).getByRole('button', { name: '標準のアイコンに戻す' }).click();
            await expect(win(page)).not.toHaveClass(/show/);
            await expect.poll(() => savedIcon(page)).toBe('library');
            await expect(editor(page)).toBeVisible();
            await reopenApp(page);
            expect(await savedIcon(page)).toBe('library');
        });

        for (const [what, pick, want] of [
            ['選ぶ', async (page) => { await input(page).fill('book'); await use(page).click(); }, 'book'],
            ['標準に戻す', (page) => win(page).getByRole('button', { name: '標準のアイコンに戻す' }).click(), 'library'],
        ]) {
            test(`「戻る」で閉じて「進む」で開き直した後も、${what}と本棚のアイコンが替わる。読み直しても同じ`, async ({ page }) => {
                await start(page, { icon: 'rocket' });
                await page.goBack();
                await expect(win(page)).not.toHaveClass(/show/);
                await page.goForward();
                await expect(win(page)).toHaveClass(/show/);
                await expect(input(page)).toBeFocused();
                // 開き直した所から「戻る」で閉じると、段は本棚管理だけになる。もう一度「進む」で開き直して選ぶ
                const faces = () => page.evaluate(() => window.bookshelf.nav.state.faces.map((f) => f.id));
                await page.goBack();
                await expect(win(page)).not.toHaveClass(/show/);
                await page.waitForTimeout(300); // 遅れて段が戻らない事を見る
                expect(await faces()).toEqual(['shelves-page']);
                await page.goForward();
                await expect(win(page)).toHaveClass(/show/);
                await pick(page);
                await expect(win(page)).not.toHaveClass(/show/);
                expect(await faces()).toEqual(['shelves-page']);
                await expect.poll(() => savedIcon(page)).toBe(want);
                await reopenApp(page);
                expect(await savedIcon(page)).toBe(want);
            });
        }

        for (const [how, close] of [
            ['×',(page) => page.locator('#icon-picker-modal-close').click()],
            ['キャンセル', (page) => page.locator('#icon-picker-cancel').click()],
            ['Esc', (page) => page.keyboard.press('Escape')],
            ['戻る', (page) => page.goBack()],
        ]) {
            test(`${how}で閉じる: アイコンは変わらず、編集の欄が開いたまま。次の「戻る」1回で本棚管理を出る`, async ({ page }) => {
                await start(page);
                await input(page).fill('ship');
                await expect(cell(page, 'ship')).toBeVisible();
                await close(page);
                await expect(win(page)).not.toHaveClass(/show/);
                await expect(editor(page)).toBeVisible();
                await expect(page).toHaveURL(/#\/shelves$/);
                expect(await savedIcon(page)).toBe('library');
                await openPicker(page); // 開き直すと初めの姿
                await expect(input(page)).toHaveValue('');
                await expect(cell(page, 'book')).toBeVisible();
                await close(page);
                await expect(win(page)).not.toHaveClass(/show/);
                await expect(editor(page)).toBeVisible();
                await page.goBack();
                await expect(page.locator('#shelves-page')).toBeHidden();
            });
        }

        test('暗い配色: × と［検索の語を消去］が見え、横にはみ出さない', async ({ page }) => {
            await start(page);
            await page.evaluate(() => document.body.classList.add('plugin-dark')); // ダークのテーマ (プラグイン) がオンの時に付く印
            await input(page).fill('zzzz');
            await expect(none(page)).toBeVisible();
            await expect(inX(page)).toBeVisible();
            // 字の色と、後ろで最初に塗られている面の色の比
            const ratio = (l) => l.evaluate((el) => {
                const rgb = (c) => (c.match(/[\d.]+/g) || []).map(Number), lum = (c) => { const [r, g, b] = c.map((v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
                let e = el, bg; while (e && ((bg = rgb(getComputedStyle(e).backgroundColor)), bg.length === 4 && bg[3] === 0)) e = e.parentElement;
                const [a, b] = [lum(rgb(getComputedStyle(el).color)), lum(bg)].sort((x, y) => y - x); return (a + 0.05) / (b + 0.05);
            });
            for (const l of [inX(page), none(page), grid(page).getByText('該当なし')]) expect(await ratio(l)).toBeGreaterThanOrEqual(4.5);
            expect(await sideways(page)).toBeLessThanOrEqual(0);
        });
    });
}

test('幅320: 開いた所・長い名前・該当なしで、横にはみ出さない', async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 700 });
    await page.addInitScript(([u, l]) => { localStorage.setItem('virtualBookshelf_userData', u); localStorage.setItem('virtualBookshelf_library', l); localStorage.setItem('bookshelf_sync', JSON.stringify({ method: 'local', methodChosen: true })); }, [read('fixture-userdata.json'), read('fixture-library.json')]);
    await page.goto('index.html#/home');
    await waitForAppLoaded(page);
    await page.locator('[data-mobile-nav="shelves"]').click();
    await page.locator('#sidebar-manage-bookshelves').click();
    await page.locator('#shelves-page .shelf-row .shelf-name').last().click();
    await page.locator('#bookshelf-icon-trigger').click();
    await expect(page.locator('#icon-picker-modal')).toHaveClass(/show/);
    const over = () => page.evaluate(() => { const c = document.querySelector('#icon-picker-modal .modal-content'); return Math.max(document.documentElement.scrollWidth - innerWidth, c.scrollWidth - c.clientWidth); });
    expect(await over()).toBeLessThanOrEqual(0);
    await page.locator('#icon-picker-lucide-input').fill('notebook-pen');
    await expect(page.locator('#icon-picker-lucide-use')).toBeEnabled();
    expect(await over()).toBeLessThanOrEqual(0);
    await page.locator('#icon-picker-lucide-input').fill('zzzz');
    await expect(page.locator('#icon-picker-grid').getByText('該当なし')).toBeVisible();
    expect(await over()).toBeLessThanOrEqual(0);
});
