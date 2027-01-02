// イシュー#1189: 記事の中の題の折り返し・文章の全画面の欄の高さと道具8つ・つまみの ↑↓・描き直すまでの間の押し。
import { test, expect } from './helpers/test-base.js';
import { bootAppForTest } from './helpers/gate-setup.js';
import { createHubStateForTest, seedHubDataForTest, seedHubLoginForTest, mockHubForTest, waitForHubStartupForTest } from './helpers/gate-hub.js';
import { canvas, getArtDraft, getArtBlocks, editArtBlockViaMenu, waitForArtTextFsEditor } from './helpers/art-editor.js';

const T0 = '2026-11-01T00:00:00.000Z';
const LONG = '2026年に読み返したい、人生を変えた小説・エッセイ・漫画のベスト50冊と、その選び方のすべて〜初心者から上級者まで、迷ったらここから始めたい保存版の読書リスト〜';

async function boot(page, title = LONG) {
    const hub = createHubStateForTest();
    seedHubDataForTest(hub);
    hub.seq += 1;
    hub.files.set('private/publish/articles.json', { etag: `"v${hub.seq}"`, content: JSON.stringify({ articles: [{
        id: 'artA', slug: 'artA', title, status: 'draft', tags: [], createdAt: T0, updatedAt: T0,
        blocks: ['あ', 'い', 'う'].map((s, i) => ({ id: 'b' + i, type: 'text', markdown: `本文${s}` })),
    }] }) });
    await seedHubLoginForTest(page, hub, { method: 'hub', library: false });
    await mockHubForTest(page, hub);
    await bootAppForTest(page);
    await waitForHubStartupForTest(page);
    await page.evaluate(() => { location.hash = '#/publish/artA'; });
    await expect.poll(async () => (await getArtDraft(page))?.id).toBe('artA');
    await expect(canvas(page).locator('.art-cv-more')).toHaveCount(3);
}
const h1 = (page) => canvas(page).locator('.article > h1').first();
const title = (page) => canvas(page).locator('.art-cv-title');
const order = async (page) => (await getArtBlocks(page)).map((b) => b.id).join(' ');
const drawn = (page) => canvas(page).locator('section[data-art-idx]').evaluateAll((l) => l.map((e) => e.innerText.match(/本文(.)/)?.[1]).join(''));
// 描き直しの予約 (80ms) を、離すまで止める＝描き直すまでの間を、待ちでなく順番で作る
const holdRedraw = (page) => page.evaluate(() => {
    const st = window.setTimeout; const ct = window.clearTimeout; const held = new Map();
    window.setTimeout = (f, ms, ...a) => { if (ms !== 80) return st(f, ms, ...a); const id = st(() => {}, 1e8); held.set(id, f); return id; };
    window.clearTimeout = (id) => { held.delete(id); ct(id); };
    window.releaseRedraw1189 = () => { window.setTimeout = st; window.clearTimeout = ct; const n = held.size; held.forEach((f) => f()); return n; };
});
const release = (page) => page.evaluate(() => window.releaseRedraw1189());

for (const w of [1280, 390, 360]) {
    test.describe(`幅 ${w}`, () => {
        test.use({ viewport: { width: w, height: 800 }, hasTouch: w < 600 });

        test('題の欄は読む時の題と同じ幅で折り返し、全部見える。改行は入らず、Enter で決まる', async ({ page }) => {
            await boot(page);
            // 字の箱 (左・幅・高さ) を、読む時の題と比べる
            const read = await h1(page).evaluate((e) => { const r = e.getBoundingClientRect(); return { l: r.left, w: r.width, t: r.top, h: r.height }; });
            await h1(page).click();
            await expect(title(page)).toBeFocused();
            const box = () => title(page).evaluate((e) => {
                const r = e.getBoundingClientRect(); const c = getComputedStyle(e); const n = (k) => parseFloat(c[k]);
                return { l: r.left + n('borderLeftWidth') + n('paddingLeft'), w: e.clientWidth - n('paddingLeft') - n('paddingRight'), t: r.top + n('borderTopWidth') + n('paddingTop'), h: e.clientHeight - n('paddingTop') - n('paddingBottom'), over: e.scrollHeight - e.clientHeight, page: e.ownerDocument.documentElement.scrollWidth - e.ownerDocument.documentElement.clientWidth };
            });
            const edit = await box();
            for (const k of ['l', 'w', 't', 'h']) expect(Math.abs(edit[k] - read[k]), `${k} ${JSON.stringify([read, edit])}`).toBeLessThanOrEqual(1);
            expect([edit.over, edit.page]).toEqual([0, 0]);
            // 打つと伸び、消すと縮む
            await title(page).evaluate((e) => e.setSelectionRange(e.value.length, e.value.length));
            await page.keyboard.insertText('あ'.repeat(60));
            const grown = await box();
            expect(grown.h).toBeGreaterThan(edit.h + 20);
            expect(grown.over).toBe(0);
            await page.keyboard.press('ControlOrMeta+a');
            await page.keyboard.insertText('短い題');
            expect((await box()).h).toBeLessThan(60);
            // 貼り付けの改行は空白1つ・終わりの改行は捨てる。カーソルは貼った字の後ろ
            await page.keyboard.insertText('の一行目\r\n二行目\n');
            const now = () => title(page).evaluate((e) => [e.value, e.selectionStart]);
            await expect.poll(now).toEqual(['短い題の一行目 二行目', 11]);
            await page.keyboard.press('Home');
            await page.keyboard.insertText('前\n');
            await expect.poll(now).toEqual(['前 短い題の一行目 二行目', 2]);
            await expect(page.locator('#art-title')).toHaveValue('前 短い題の一行目 二行目');
            // 変換を決める Enter では終わらない
            const go = (o) => title(page).evaluate((e, x) => { e.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true, ...x })); }, o);
            await go({ isComposing: true });
            await expect(title(page)).toBeFocused();
            await page.keyboard.press('Enter');
            await expect(title(page)).toHaveCount(0);
            await expect(h1(page)).toHaveText('前 短い題の一行目 二行目');
            expect((await getArtDraft(page)).title).toBe('前 短い題の一行目 二行目');
        });

        test('動かした直後は、描き直すまで ⋯・＋・ブロックを押しても何も起きず、描き直した後は正しいブロックに効く', async ({ page }) => {
            await boot(page, '題');
            await holdRedraw(page);
            await canvas(page).locator('.art-cv-more').nth(0).click();
            await page.locator('#art-blk-menu [data-blk-act="down"]').click();
            await expect.poll(() => order(page)).toBe('b1 b0 b2');
            expect(await drawn(page)).toBe('あいう'); // 絵はまだ前の並び
            await canvas(page).locator('.art-cv-more').nth(0).click();
            await expect(page.locator('#art-blk-menu')).toBeHidden();
            await canvas(page).locator('.art-cv-ins-btn').nth(0).click();
            await expect(page.locator('#art-add-sheet')).toBeHidden();
            await canvas(page).locator('section.art-cv-blk p').nth(0).click();
            await expect(page.locator('#art-edit-view')).toHaveAttribute('data-art-mode', 'edit');
            expect(await release(page)).toBeGreaterThan(0);
            await expect.poll(() => drawn(page)).toBe('いあう');
            await canvas(page).locator('.art-cv-more').nth(0).click();
            await expect(page.locator('#art-blk-menu')).toBeVisible();
            await page.locator('#art-blk-menu [data-blk-act="delete"]').click();
            await expect.poll(() => order(page)).toBe('b0 b2');
        });

        test('ブロックを消した直後でも、題は押した1回で打てる (題は番号を使わない)。打ち終わると絵が今の並びになる', async ({ page }) => {
            await boot(page, '題');
            await holdRedraw(page);
            await canvas(page).locator('.art-cv-more').nth(0).click();
            await page.locator('#art-blk-menu [data-blk-act="delete"]').click();
            await expect.poll(() => order(page)).toBe('b1 b2');
            await h1(page).click();
            await expect(title(page)).toBeFocused();
            await release(page);
            await page.keyboard.insertText('の続き');
            await expect(title(page)).toBeFocused(); // 描き直しが打っている途中の欄を消さない
            await page.keyboard.press('Enter');
            await expect.poll(() => drawn(page)).toBe('いう');
            await expect(h1(page)).toContainText('の続き');
        });

        test('題を打った直後の＋は、描き直しを待つ間でも1回で開く (並びが同じ間は受ける)', async ({ page }) => {
            await boot(page, '題');
            await h1(page).click();
            await page.keyboard.insertText('の続き');
            await holdRedraw(page);
            await canvas(page).locator('.art-cv-ins-btn').last().click();
            await expect(page.locator('#art-add-sheet')).toBeVisible();
            expect(await release(page)).toBeGreaterThan(0);
            expect((await getArtDraft(page)).title).toContain('の続き');
        });

        if (w < 600) test('文章の全画面: 欄が画面の下まで在り、キーボードが出たらその上で終わる。道具8つは枠の中', async ({ page }) => {
            await boot(page);
            await editArtBlockViaMenu(page, 0);
            await waitForArtTextFsEditor(page);
            const cm = page.locator('#art-edit-view .CodeMirror');
            const bottom = () => cm.evaluate((e) => e.getBoundingClientRect().bottom);
            const gap = 800 - await bottom();
            expect(gap).toBeGreaterThanOrEqual(0);
            expect(gap).toBeLessThanOrEqual(16);
            const bar = await page.locator('#art-edit-view .editor-toolbar').evaluate((t) => {
                const o = t.getBoundingClientRect();
                return { l: o.left, r: o.right, b: [...t.querySelectorAll('button')].map((b) => { const r = b.getBoundingClientRect(); const s = b.querySelector('.mde-tb-lbl').getBoundingClientRect(); return { l: r.left, r: r.right, h: r.height, tl: s.left, tr: s.right }; }) };
            });
            expect(bar.b).toHaveLength(8);
            expect(bar.b[0].l).toBeGreaterThanOrEqual(bar.l + 4);
            expect(bar.b[7].r).toBeLessThanOrEqual(bar.r - 4);
            for (const b of bar.b) { expect(b.r - b.l).toBeGreaterThanOrEqual(36); expect(b.h).toBeGreaterThanOrEqual(44); expect(b.tl).toBeGreaterThanOrEqual(b.l - 0.5); expect(b.tr).toBeLessThanOrEqual(b.r + 0.5); }
            // 長い文は欄の中だけを送る
            await cm.click();
            await page.keyboard.insertText('長い文章の行。\n'.repeat(60));
            expect(800 - await bottom()).toBeCloseTo(gap, 0);
            // キーボード (可視域だけが縮む形)
            await page.evaluate(() => { const vv = window.visualViewport; Object.defineProperty(vv, 'height', { configurable: true, get: () => 460 }); vv.dispatchEvent(new Event('resize')); });
            await expect.poll(bottom).toBeLessThanOrEqual(460);
            expect(await bottom()).toBeGreaterThan(380);
            // カーソルの居る行の下の端 (スマホの入力は contenteditable で、カーソルの要素が無い)
            const caret = () => cm.evaluate((e) => {
                const cur = e.querySelector('.CodeMirror-cursor'); const n = window.getSelection().anchorNode;
                return (cur || (n.nodeType === 1 ? n : n.parentElement).closest('.CodeMirror-line')).getBoundingClientRect().bottom;
            });
            await expect.poll(async () => await caret() - await bottom()).toBeLessThanOrEqual(1);
            expect(await caret()).toBeGreaterThan(0);
            // 打った直後 (値へ写る前) と変換の途中にキーボードの高さが変わっても、字が残る
            await cm.evaluate((e) => {
                const vv = window.visualViewport; const c = e.CodeMirror; const inp = c.getInputField();
                const kb = (h) => { Object.defineProperty(vv, 'height', { configurable: true, get: () => h }); vv.dispatchEvent(new Event('resize')); };
                document.execCommand('insertText', false, '直後の字');
                kb(440);
                if (!inp.isContentEditable) return;
                inp.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true, data: '' }));
                document.execCommand('insertText', false, '変換の字');
                kb(430);
                inp.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true, data: '変換の字' }));
            });
            const typed = () => cm.evaluate((e) => [e.CodeMirror.getValue().split('直後の字').length - 1, e.CodeMirror.getValue().split('変換の字').length - 1, e.querySelector('[contenteditable="true"]') ? 1 : 0]);
            await expect.poll(async () => { const [x, y, ce] = await typed(); return [x, y === ce]; }).toEqual([1, true]);
            await page.evaluate(() => { const vv = window.visualViewport; delete vv.height; document.activeElement.blur(); vv.dispatchEvent(new Event('resize')); });
            await expect.poll(async () => Math.round(800 - await bottom())).toBe(Math.round(gap));
            await page.locator('#art-fs-done').click();
            await expect.poll(async () => (await getArtBlocks(page))[0].markdown).toContain('長い文章の行。');
            await expect(page.locator('#art-edit-view')).not.toHaveAttribute('data-fs-kb', /.*/);
        });

        test('文章の全画面の書く欄は、暗い配色では道具の列と同じ暗い地・明るい字になる。明るい配色は白のまま', async ({ page }) => {
            await boot(page, '題');
            await editArtBlockViaMenu(page, 0);
            await waitForArtTextFsEditor(page);
            const colors = () => page.evaluate(() => {
                const g = (q) => getComputedStyle(document.querySelector('#art-edit-view .art-fs-text-editor ' + q));
                return [g('.CodeMirror').backgroundColor, g('.editor-toolbar').backgroundColor, g('.CodeMirror').color, g('.CodeMirror').borderTopColor];
            });
            expect((await colors())[0]).toBe('rgb(255, 255, 255)');
            await page.evaluate(async () => {
                const mod = await import('/plugins-sample/dark-theme/index.js');
                mod.activate(window.bookshelf.pluginAPI.forPlugin('dark-theme'), { id: 'dark-theme' });
                document.body.classList.add('plugin-dark');
            });
            await expect.poll(colors).toEqual(['rgb(29, 32, 38)', 'rgb(29, 32, 38)', 'rgb(230, 232, 236)', 'rgb(44, 49, 58)']);
        });

        if (w > 900) test('つまみ: ↑↓ と Alt+↑↓ で1つ動き、描き直しを待たずに続けて押した分も効く。端と Shift では動かない', async ({ page }) => {
            await boot(page, '題');
            const grip = (i) => canvas(page).locator(`.art-cv-grip[data-blk-idx="${i}"]`);
            await grip(0).focus();
            await page.keyboard.press('ArrowUp');
            await page.keyboard.press('Shift+ArrowDown');
            expect(await order(page)).toBe('b0 b1 b2');
            await page.keyboard.press('ArrowDown');
            await expect.poll(() => drawn(page)).toBe('いあう');
            await expect(grip(1)).toBeFocused();
            await page.keyboard.press('Alt+ArrowUp');
            await expect.poll(() => drawn(page)).toBe('あいう');
            await expect(grip(0)).toBeFocused();
            await holdRedraw(page);
            await page.keyboard.press('ArrowDown');
            await page.keyboard.press('ArrowDown');
            expect(await order(page)).toBe('b1 b2 b0');
            await release(page);
            await expect.poll(() => drawn(page)).toBe('いうあ');
            await expect(grip(2)).toBeFocused();
        });
    });
}
