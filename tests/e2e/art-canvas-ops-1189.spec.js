// イシュー#1189: 記事の中の題の折り返し・文章の全画面の欄の高さと道具8つ・つまみの ↑↓・描き直すまでの間の押し。
// イシュー#1214: 描き直すまでの間と、押している間に描き直しが来た時の押し。押した時に見えていたブロックに、1回で効く。
// イシュー#1226: ブロックの全画面から［完了］で戻ってから、描き直すまでの間の押し。
import { test, expect } from './helpers/test-base.js';
import { bootAppForTest } from './helpers/gate-setup.js';
import { createHubStateForTest, seedHubDataForTest, seedHubLoginForTest, mockHubForTest, waitForHubStartupForTest } from './helpers/gate-hub.js';
import { canvas, getArtDraft, getArtBlocks, setArtBlocks, editArtBlockViaMenu, waitForArtTextFsEditor } from './helpers/art-editor.js';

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
const orderNew = async (page) => (await order(page)).split(' ').map((id) => (/^b[012]$/.test(id) ? id : '新')).join(' ');
const drawn = (page) => canvas(page).locator('section[data-art-idx]').evaluateAll((l) => l.map((e) => e.innerText.match(/本文(.)/)?.[1]).join(''));
// 描き直しの予約 (80ms) を、離すまで止める＝描き直すまでの間を、待ちでなく順番で作る
const holdRedraw = (page) => page.evaluate(() => {
    const st = window.setTimeout; const ct = window.clearTimeout; const held = new Map();
    window.setTimeout = (f, ms, ...a) => { if (ms !== 80) return st(f, ms, ...a); const id = st(() => {}, 1e8); held.set(id, f); return id; };
    window.clearTimeout = (id) => { held.delete(id); ct(id); };
    window.releaseRedraw1189 = () => { window.setTimeout = st; window.clearTimeout = ct; const n = held.size; held.forEach((f) => f()); return n; };
});
const release = (page) => page.evaluate(() => window.releaseRedraw1189());

const blkMenu = (page) => page.locator('#art-blk-menu');
const addSheet = (page) => page.locator('#art-add-sheet');
const center = async (loc) => { const b = await loc.boundingBox(); return { x: b.x + b.width / 2, y: b.y + b.height / 2 }; };
// 絵の n 番目のブロックを ⋯ から1つ下へ
const move = async (page, n) => { await canvas(page).locator('.art-cv-more').nth(n).click(); await blkMenu(page).locator('[data-blk-act="down"]').click(); };
// 「あ」を下へ動かし、描き直しは止めたまま: 絵は あいう・今の並びは いあう
async function moveThenHold(page) {
    await boot(page, '題');
    await holdRedraw(page);
    await move(page, 0);
    await expect.poll(() => order(page)).toBe('b1 b0 b2');
    expect(await drawn(page)).toBe('あいう');
}
// 2番目のブロックの全画面から［完了］で戻り、描き直しは止めたまま: 出ている絵は、全画面の間に描いた物
async function doneThenHold(page, whileFs = async () => {}) {
    await boot(page, '題');
    await editArtBlockViaMenu(page, 1);
    await waitForArtTextFsEditor(page);
    await expect(canvas(page).locator('.art-cv-more')).toHaveCount(0); // 全画面の間の描き直しが済んだ
    await holdRedraw(page);
    await whileFs();
    await page.locator('#art-fs-done').click();
    await expect(page.locator('#art-edit-view')).toHaveAttribute('data-art-mode', 'edit');
    await expect(h1(page)).toBeVisible();
}
// 押し始めて、離す・取り消すは呼び手が決める。指は chromium だけが作れる (webkit はマウスで代える)
async function press(page, browserName, touch, at) {
    if (touch && browserName === 'chromium') {
        const cdp = await page.context().newCDPSession(page);
        const send = (type) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchStart' ? [at] : [] });
        await send('touchStart');
        return { up: () => send('touchEnd'), cancel: () => send('touchCancel') };
    }
    await page.mouse.move(at.x, at.y);
    await page.mouse.down();
    return { up: () => page.mouse.up(), cancel: () => canvas(page).locator('body').evaluate((b) => b.dispatchEvent(new PointerEvent('pointercancel', { bubbles: true }))) };
}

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

        test('動かした直後の ⋯ は、描き直した後に、押した時に見えていたブロックで開く。［削除］で消えるのもそのブロック', async ({ page }) => {
            await moveThenHold(page);
            await canvas(page).locator('.art-cv-more').nth(0).click(); // 絵では「あ」・今の並びでは「い」が1番目
            expect(await release(page)).toBeGreaterThan(0);
            await expect(blkMenu(page)).toBeVisible();
            expect(await drawn(page)).toBe('いあう');
            await blkMenu(page).locator('[data-blk-act="delete"]').click();
            await expect.poll(() => order(page)).toBe('b1 b2');
            await expect.poll(() => drawn(page)).toBe('いう');
        });

        test('動かした直後の＋は、描き直した後に開き、押した時にすぐ下に見えていたブロックの前へ入る', async ({ page }) => {
            await moveThenHold(page);
            await canvas(page).locator('.art-cv-ins-btn').nth(0).click(); // 絵では「あ」のすぐ上
            expect(await release(page)).toBeGreaterThan(0);
            await expect(addSheet(page)).toBeVisible();
            expect(await drawn(page)).toBe('いあう');
            await addSheet(page).locator('[data-block-type="text"]').click();
            await expect.poll(() => orderNew(page)).toBe('b1 新 b0 b2');
        });

        test('動かした直後に本文を押すと、描き直しを待たずに、見えていたブロックの編集が開く', async ({ page }) => {
            await moveThenHold(page);
            await canvas(page).locator('section.art-cv-blk p').nth(0).click();
            await waitForArtTextFsEditor(page);
            expect(await page.locator('#art-edit-view .CodeMirror').evaluate((e) => e.CodeMirror.getValue())).toBe('本文あ');
            await release(page);
        });

        test('描き直しを待つ間に覚えた ⋯ は、ブロックが消えた・ほかの面が開いた・次の物を押した時は開かない', async ({ page }) => {
            await moveThenHold(page);
            await canvas(page).locator('.art-cv-more').nth(2).click();
            await setArtBlocks(page, (await getArtBlocks(page)).filter((b) => b.id !== 'b2')); // 別の端末の変更が届いて消えた時の代わり
            await release(page);
            await expect.poll(() => drawn(page)).toBe('いあ');
            await expect(blkMenu(page)).toBeHidden();
            // 次の物 (＋) を押した: ＋ だけが開く
            await holdRedraw(page);
            await move(page, 0);
            await canvas(page).locator('.art-cv-more').nth(0).click();
            await canvas(page).locator('.art-cv-ins-btn').nth(0).click();
            await release(page);
            await expect(addSheet(page)).toBeVisible();
            await expect(blkMenu(page)).toBeHidden();
            await page.keyboard.press('Escape');
            await expect(addSheet(page)).toBeHidden();
            // ほかの面が開いた
            await holdRedraw(page);
            await move(page, 0);
            await canvas(page).locator('.art-cv-more').nth(0).click();
            await page.locator('#art-more-btn').click();
            await expect(page.locator('#art-more-menu')).toBeVisible();
            await release(page);
            await expect.poll(() => drawn(page)).toBe('いあ');
            await expect(blkMenu(page)).toBeHidden();
        });

        if (w !== 360) for (const [name, sel] of [['⋯', '.art-cv-more'], ['＋', '.art-cv-ins-btn'], ['題', '.article > h1']]) test(`動かしてすぐ${name}を押し始め、押している間に描き直しが来ても、離すと1回で、見えていた所に効く`, async ({ page, browserName }) => {
            await moveThenHold(page);
            const finger = await press(page, browserName, w < 600, await center(canvas(page).locator(sel).nth(0)));
            expect(await release(page)).toBeGreaterThan(0);
            await page.waitForTimeout(w < 600 ? 300 : 400); // 押している長さ (指は 500ms から長押しになるので短くする)。この間に描き直しの組み立てが終わる
            await finger.up();
            if (name === '⋯') {
                await blkMenu(page).locator('[data-blk-act="delete"]').click();
                await expect.poll(() => order(page)).toBe('b1 b2');
                await expect.poll(() => drawn(page)).toBe('いう');
                return;
            }
            if (name === '＋') {
                await addSheet(page).locator('[data-block-type="text"]').click();
                await expect.poll(() => orderNew(page)).toBe('b1 新 b0 b2');
                return;
            }
            // 題を打ち始めた: 待っていた描き直しは捨てるが、打った字は残り、打ち終えると絵が今の並びになる
            await expect(title(page)).toBeFocused();
            await page.keyboard.press('End');
            await page.keyboard.insertText('の続き');
            await expect(title(page)).toHaveValue('題の続き');
            await page.keyboard.press('Enter');
            await expect(h1(page)).toHaveText('題の続き');
            await expect.poll(() => drawn(page)).toBe('いあう');
        });

        if (w !== 360) for (const [name, sel, across] of [['題', '.article > h1'], ['題', '.article > h1', true], ['本文', 'section[data-art-idx="2"] p'], ['⋯', '.art-cv-more'], ['＋', '.art-cv-ins-btn']]) test(`全画面から［完了］で戻ってすぐ${name}を押すと、描き直しを待たずに1回で効く${across ? ' (押している間に描き直しが来ても)' : ''}`, async ({ page, browserName }) => {
            await doneThenHold(page);
            const target = canvas(page).locator(sel).first();
            await expect(target).toBeVisible({ timeout: 2000 });
            await target.scrollIntoViewIfNeeded(); // webkit の 1280 では、題が頭の帯の下に隠れている
            const finger = await press(page, browserName, w < 600, await center(target));
            if (across) {
                expect(await release(page)).toBeGreaterThan(0);
                await page.waitForTimeout(300); // 押している長さ。この間に描き直しの組み立てが終わる
            }
            await finger.up();
            if (name === '題') {
                await expect(title(page)).toBeFocused({ timeout: 2000 });
                if (!across) expect(await release(page)).toBeGreaterThan(0);
                await page.keyboard.press('End');
                await page.keyboard.insertText('の続き');
                await page.waitForTimeout(300); // 描き直しが来ても、打っている欄は消えない
                await expect(title(page)).toBeFocused();
                await expect(title(page)).toHaveValue('題の続き');
                await canvas(page).locator('body').evaluate((b) => { b.dataset.before1226 = '1'; });
                await page.keyboard.press('Enter');
                await expect(canvas(page).locator('body[data-before1226]')).toHaveCount(0); // 打ち終えた後の描き直しが済んだ
                await expect(h1(page)).toHaveText('題の続き');
                await expect(canvas(page).locator('.art-cv-more')).toHaveCount(3);
                // フォーカスが、全画面で編集していたブロックの ⋯ へ飛ばない
                await expect(canvas(page).locator('button:focus')).toHaveCount(0);
                return;
            }
            if (name === '本文') {
                await waitForArtTextFsEditor(page);
                expect(await page.locator('#art-edit-view .CodeMirror').evaluate((e) => e.CodeMirror.getValue())).toBe('本文う');
                await release(page);
                return;
            }
            await expect(name === '⋯' ? blkMenu(page) : addSheet(page)).toBeVisible({ timeout: 2000 });
            expect(await release(page)).toBeGreaterThan(0);
            await page.waitForTimeout(300); // 描き直しが来ても、開いた面は残る
            if (name === '⋯') {
                await blkMenu(page).locator('[data-blk-act="delete"]').click();
                await expect.poll(() => order(page)).toBe('b1 b2');
                return;
            }
            await addSheet(page).locator('[data-block-type="text"]').click();
            await expect.poll(() => orderNew(page)).toBe('新 b0 b1 b2');
        });

        if (w !== 360) test('全画面の間に並びが変わった時は、［完了］の直後の押しは別のブロックに効かず、描き直した後に、見えているブロックに効く', async ({ page, browserName }) => {
            // 別の端末の変更が届いて「い」が先頭へ来た時の代わり。絵は あいう・今の並びは いあう
            await doneThenHold(page, async () => { const [a, b, c] = await getArtBlocks(page); await setArtBlocks(page, [b, a, c]); });
            expect([await order(page), await drawn(page)]).toEqual(['b1 b0 b2', 'あいう']);
            await expect(canvas(page).locator('.art-cv-more, .art-cv-ins-btn')).toHaveCount(0);
            const first = canvas(page).locator('section[data-art-idx="0"] p');
            await first.scrollIntoViewIfNeeded();
            await (await press(page, browserName, w < 600, await center(first))).up();
            await page.waitForTimeout(300);
            await expect(page.locator('#art-edit-view')).toHaveAttribute('data-art-mode', 'edit'); // 「い」の編集が開いたりしない
            expect(await release(page)).toBeGreaterThan(0);
            await expect.poll(() => drawn(page)).toBe('いあう');
            // ここからは描き直しが止まっていない。全画面を閉じた後にもう1回来る事も在る (webkit) ので、絵が替わったら測り直す押し方で押す
            const tap = (loc) => (w < 600 ? loc.tap() : loc.click());
            await expect(canvas(page).locator('.art-cv-more')).toHaveCount(3);
            await tap(canvas(page).locator('.art-cv-more').nth(0));
            await blkMenu(page).locator('[data-blk-act="delete"]').click();
            await expect.poll(() => order(page)).toBe('b0 b2');
            await expect.poll(() => drawn(page)).toBe('あう');
            await tap(canvas(page).locator('section[data-art-idx="1"] p'));
            await waitForArtTextFsEditor(page);
            expect(await page.locator('#art-edit-view .CodeMirror').evaluate((e) => e.CodeMirror.getValue())).toBe('本文う');
            await page.locator('#art-fs-done').click();
            await expect(canvas(page).locator('.art-cv-ins-btn')).toHaveCount(3);
            await tap(canvas(page).locator('.art-cv-ins-btn').nth(1));
            await addSheet(page).locator('[data-block-type="text"]').click();
            await expect.poll(() => orderNew(page)).toBe('b0 新 b2');
        });

        if (w !== 360) test('押したまま取り消しになった後も、押したまま画面を離れた後も、描き直しは進む', async ({ page, browserName }) => {
            await moveThenHold(page);
            const at = await center(canvas(page).locator('.art-cv-more').nth(0));
            const finger = await press(page, browserName, w < 600, at);
            await release(page);
            await page.waitForTimeout(300);
            expect(await drawn(page)).toBe('あいう'); // 押している間は書き換えない
            await finger.cancel();
            await expect.poll(() => drawn(page)).toBe('いあう');
            await expect(blkMenu(page)).toBeHidden();
            await page.mouse.move(2, 2);
            await page.mouse.up(); // マウスのボタンを、絵の外で戻す (指はもう離れている)
            // 離した知らせが来ないまま一覧へ移り、開き直す
            await press(page, browserName, w < 600, await center(canvas(page).locator('.art-cv-more').nth(1)));
            await page.evaluate(() => { location.hash = '#/publish'; });
            await expect(page.locator('#art-list-view')).toBeVisible();
            await page.evaluate(() => { location.hash = '#/publish/artA'; });
            await expect.poll(() => drawn(page)).toBe('いあう');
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

        if (w > 900) test('つまみで引いている途中に描き直しが来ても落とせ、見えていた所へ入る。取り消すと動かない', async ({ page }) => {
            await moveThenHold(page);
            const line = canvas(page).locator('.art-cv-dropline');
            const grab = async () => {
                const gap = await center(canvas(page).locator('.art-cv-ins').nth(0));
                const g = await center(canvas(page).locator('.art-cv-grip').nth(2));
                await page.mouse.move(g.x, g.y);
                await page.mouse.down();
                await page.mouse.move(g.x, gap.y, { steps: 4 });
                await expect(line).toBeVisible();
            };
            await grab(); // 絵では「う」を「あ」の上へ
            expect(await release(page)).toBeGreaterThan(0);
            await page.waitForTimeout(300); // 描き直しの組み立てが終わって、離すのを待っている
            await expect(line).toBeVisible();
            await page.mouse.up();
            await expect.poll(() => order(page)).toBe('b1 b2 b0');
            await expect.poll(() => drawn(page)).toBe('いうあ');
            // 取り消し: 線が消え、並びはそのまま。待っていた描き直しは進む
            await holdRedraw(page);
            await move(page, 0);
            await grab();
            await release(page);
            await canvas(page).locator('body').evaluate((b) => b.dispatchEvent(new PointerEvent('pointercancel', { bubbles: true })));
            await expect(line).toHaveCount(0);
            await expect.poll(() => drawn(page)).toBe('ういあ');
            await page.mouse.up();
            expect(await order(page)).toBe('b2 b1 b0');
        });

        if (w > 900) test('Space で押している間に描き直しが来ても、⋯ が1回で開く', async ({ page }) => {
            await moveThenHold(page);
            await canvas(page).locator('.art-cv-more').nth(0).focus();
            await page.keyboard.down('Space');
            await release(page);
            await page.waitForTimeout(300);
            await page.keyboard.up('Space');
            await expect(blkMenu(page)).toBeVisible();
            expect(await drawn(page)).toBe('いあう');
            await blkMenu(page).locator('[data-blk-act="delete"]').click();
            await expect.poll(() => order(page)).toBe('b1 b2');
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
