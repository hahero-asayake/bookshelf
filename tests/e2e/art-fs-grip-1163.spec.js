// イシュー#1163 (設計書24 L-4・ADR-272): 記事の本棚ブロックの全画面 (art-fs) の、1冊の行のつまみ。
//   指の取り違え (ADR-113 で前のつまみをやめた理由): つまみの外から送る・つまみを押して少し動かす・途中で取り消す、のどれでも並びは変わらない
//   移動: つまみから別の行まで動かして離すと動き、［元に戻す］で戻る (指・マウス)。つまみに合わせて ↑↓・Alt+↑↓ でも1つ動く
// 指の作り方は2通り:
//   本物の指: chromium だけ。CDP の Input.dispatchTouchEvent (ブラウザのタッチ→ポインタの変換と、送りを通す)
//   直送: chromium と webkit。PointerEvent (pointerType:'touch') を押した要素へ送り続ける (指は押した要素が捕まえる＝本物と同じ届き方)
import { test, expect } from './helpers/test-base.js';
import { bootAppForTest } from './helpers/gate-setup.js';
import { createHubStateForTest, mockHubForTest, seedHubDataForTest, seedHubLoginForTest, waitForHubStartupForTest } from './helpers/gate-hub.js';
import { addBlock, openArtSheet, closeArtSheet, fillArtTitle, getArtBlocks } from './helpers/art-editor.js';

test.describe.configure({ timeout: 120_000 }); // 本を1冊ずつ入れる準備が、混んだ機械の webkit では60秒に届く

const rows = (page) => page.locator('#art-blocks .art-fs-row');
const grip = (page, n) => rows(page).nth(n).locator('.art-fs-grip');
const ids = (page) => rows(page).evaluateAll((els) => els.map((e) => e.dataset.itemId));
const savedIds = (page) => getArtBlocks(page).then((bs) => bs.find((b) => b.type === 'shelf').items.map((it) => it.id));
const ghost = (page) => page.locator('body > .drag-ghost');
const marks = (page) => page.locator('#art-blocks .is-dragging, #art-blocks [class*="art-fs-drop-"], #art-blocks [data-drop-zone]');
const undo = (page) => page.locator('#toast-container .toast', { hasText: '本を移動しました。' }).getByRole('button', { name: '元に戻す' });
const mid = async (loc) => { const b = await loc.boundingBox(); return { x: Math.round(b.x + b.width / 2), y: Math.round(b.y + b.height / 2) }; };
const moved = (list, from, to) => { const a = [...list]; a.splice(to, 0, ...a.splice(from, 1)); return a; };

async function openFs(page, n = 4) {
    await page.setViewportSize({ width: 390, height: 844 });
    const hub = createHubStateForTest();
    seedHubDataForTest(hub);
    await seedHubLoginForTest(page, hub, { method: 'hub', library: false });
    await mockHubForTest(page, hub);
    await bootAppForTest(page);
    await waitForHubStartupForTest(page);
    // 混んだ機械で、［元に戻す］を押す前に8秒の知らせが消えないようにする
    await page.evaluate(() => { const t = window.toast; window.toast = (m, o = {}) => t(m, o.action ? { ...o, duration: 60_000 } : o); });
    await page.evaluate(() => window.bookshelf.openPublishPagesModal());
    await page.click('#art-new');
    await fillArtTitle(page, '1163 のつまみ');
    await addBlock(page, 'shelf', 'first');
    await openArtSheet(page);
    const books = await page.locator('#art-drawer-list .art-drawer-item').count();
    for (let i = 0; i < n; i++) {
        await page.locator('#art-drawer-list .art-drawer-item').nth(i % books).click(); // 見本の冊数を超える分は、同じ本をもう1度入れる
        await expect(rows(page)).toHaveCount(i + 1);
    }
    await closeArtSheet(page);
    await expect(page.locator('#art-drawer')).not.toHaveClass(/is-open/);
    await expect(page.locator('#art-drawer')).not.toBeInViewport({ ratio: 0.01 });
    // 並びは画面 (行) と下書きの両方で見る。影が1度でも出たかは印で残す
    await page.evaluate(() => {
        window.__ghosts = 0;
        new MutationObserver((ms) => ms.forEach((m) => m.addedNodes.forEach((x) => { if (x.classList && x.classList.contains('drag-ghost')) window.__ghosts++; }))).observe(document.body, { childList: true });
    });
    return ids(page);
}
const ghosts = (page) => page.evaluate(() => window.__ghosts);
async function expectSame(page, before) {
    await expect(ghost(page)).toHaveCount(0);
    await expect(marks(page)).toHaveCount(0);
    expect(await ids(page)).toEqual(before);
    expect(await savedIds(page)).toEqual(before);
    await expect(undo(page)).toHaveCount(0);
}

async function cdpFinger(page) {
    const cdp = await page.context().newCDPSession(page);
    const send = (type, p) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: p ? [{ x: p.x, y: p.y, id: 1 }] : [] });
    return { down: (p) => send('touchStart', p), move: (p) => send('touchMove', p), up: () => send('touchEnd'), cancel: () => send('touchCancel') };
}
function directFinger(page) {
    let last = null;
    const send = (type, p) => page.evaluate(([t, x, y]) => {
        if (t === 'pointerdown') window.__finger = document.elementFromPoint(x, y);
        const to = window.__finger.isConnected ? window.__finger : document; // 描き直しで押した要素が消えた時
        to.dispatchEvent(new PointerEvent(t, { bubbles: true, cancelable: true, pointerType: 'touch', pointerId: 1, isPrimary: true, button: t === 'pointermove' ? -1 : 0, clientX: x, clientY: y }));
    }, [type, (last = p || last).x, last.y]);
    return { down: (p) => send('pointerdown', p), move: (p) => send('pointermove', p), up: () => send('pointerup'), cancel: () => send('pointercancel') };
}
/** from から to まで、steps 回に分けて動かす (押すのは済んでいる) */
async function glide(f, from, to, steps = 10) {
    for (let i = 1; i <= steps; i++) await f.move({ x: Math.round(from.x + (to.x - from.x) * i / steps), y: Math.round(from.y + (to.y - from.y) * i / steps) });
}

for (const how of ['本物の指', '直送']) {
    test.describe(`指 (${how})`, () => {
        test.skip(({ browserName }) => how === '本物の指' && browserName !== 'chromium', 'CDP の指は chromium だけ');
        test.use({ hasTouch: true });
        const finger = (page) => (how === '本物の指' ? cdpFinger(page) : directFinger(page));

        test('つまみの外 (題の所) から縦に送っても、並びは変わらず影も出ない', async ({ page }) => {
            const before = await openFs(page, 7); // 画面に入り切らない冊数＝本当に送れる
            const col = page.locator('#art-edit-view .art-col');
            const top0 = await col.evaluate((e) => e.scrollTop);
            const f = await finger(page);
            const from = await mid(rows(page).nth(3).locator('.art-fs-ttl'));
            await f.down(from);
            await glide(f, from, { x: from.x, y: from.y - 120 });
            await expect(ghost(page)).toHaveCount(0);
            await f.up();
            if (how === '本物の指') await expect.poll(() => col.evaluate((e) => e.scrollTop), { message: '一覧は送れている' }).toBeGreaterThan(top0 + 50);
            await expectSame(page, before);
            expect(await ghosts(page)).toBe(0);
        });

        test('つまみを押して5px 以内で離す・6px を超えて動かして同じ行で離す、のどちらも並びは変わらない', async ({ page }) => {
            const before = await openFs(page);
            // 見るのは動かした距離の判定。混んだ機械では 5px 動かす間に 450ms を超え、長押しの影 (並びは変わらない) が先に出るので、長押しの時計だけ止める
            await page.evaluate(() => { const st = window.setTimeout; window.setTimeout = (fn, ms, ...a) => st(fn, ms === 450 ? 600_000 : ms, ...a); });
            const f = await finger(page);
            const g = await mid(grip(page, 1));
            await f.down(g);
            await glide(f, g, { x: g.x, y: g.y + 5 }, 5);
            await f.up();
            await expectSame(page, before);
            expect(await ghosts(page), '5px では始まらない').toBe(0);
            await f.down(g);
            await glide(f, g, { x: g.x, y: g.y + 20 }, 10);
            await expect(ghost(page), '6px を超えると影が出る').toHaveCount(1);
            await f.up();
            await expectSame(page, before);
        });

        test('別の行の上まで動かした所で取り消されると、並びは変わらず影と印が残らない。次の移動は普通にできる', async ({ page }) => {
            const before = await openFs(page);
            const f = await finger(page);
            const g = await mid(grip(page, 0));
            const to = await mid(grip(page, 2));
            await f.down(g);
            await glide(f, g, { x: to.x, y: to.y + 20 });
            await expect(ghost(page)).toHaveCount(1);
            await expect(rows(page).nth(2)).toHaveClass(/art-fs-drop-after/);
            await f.cancel();
            await expectSame(page, before);
            await f.down(g);
            await glide(f, g, { x: to.x, y: to.y + 20 });
            await f.up();
            await expect.poll(() => ids(page)).toEqual(moved(before, 0, 2));
        });

        test('つまみから別の行まで動かして離すと移動し、［元に戻す］で戻る', async ({ page }) => {
            const before = await openFs(page);
            const f = await finger(page);
            const g = await mid(grip(page, 0));
            const to = await mid(grip(page, 2));
            await f.down(g);
            await glide(f, g, { x: to.x, y: to.y + 20 }); // 3行目の下半分＝3行目の後ろ
            await f.up();
            await expect.poll(() => ids(page)).toEqual(moved(before, 0, 2));
            await expect(ghost(page)).toHaveCount(0);
            await expect(marks(page)).toHaveCount(0);
            expect(await savedIds(page)).toEqual(moved(before, 0, 2));
            await undo(page).click();
            await expectSame(page, before);
        });
    });
}

test.describe('マウス', () => {
    const drag = async (page, from, to) => {
        await page.mouse.move(from.x, from.y);
        await page.mouse.down();
        await page.mouse.move(to.x, to.y, { steps: 8 });
    };
    test('上へ動かす・下へ動かす・［元に戻す］。つまみの外からは動かない', async ({ page }) => {
        const before = await openFs(page);
        let a = await mid(grip(page, 3)); let b = await mid(grip(page, 1));
        await drag(page, a, { x: b.x, y: b.y - 20 }); // 2行目の上半分＝2行目の前
        await expect(rows(page).nth(1)).toHaveClass(/art-fs-drop-before/);
        await page.mouse.up();
        await expect.poll(() => ids(page)).toEqual(moved(before, 3, 1));
        await expect(rows(page).nth(1).locator('.art-fs-grip')).toBeFocused();
        await undo(page).click();
        await expectSame(page, before);
        a = await mid(rows(page).nth(0).locator('.art-fs-ttl')); b = await mid(rows(page).nth(2).locator('.art-fs-ttl'));
        await drag(page, a, b);
        await page.mouse.up();
        await expectSame(page, before);
    });

    test('速く引いて、1回の動きで行の外へ出ても動かせる。離した後に残らない', async ({ page }) => {
        const before = await openFs(page);
        const a = await mid(grip(page, 0)); const b = await mid(grip(page, 2));
        await page.mouse.move(a.x, a.y);
        await page.mouse.down();
        await page.mouse.move(b.x, b.y + 20);
        await page.mouse.move(b.x, b.y + 21);
        await page.mouse.up();
        await expect.poll(() => ids(page)).toEqual(moved(before, 0, 2));
        await page.mouse.move(a.x, a.y); // 押していない動きでは何も始まらない
        await page.mouse.move(b.x, b.y, { steps: 4 });
        await expect(ghost(page)).toHaveCount(0);
        expect(await ids(page)).toEqual(moved(before, 0, 2));
    });

    test('動かしている間の Esc は移動だけをやめ、全画面は閉じない', async ({ page }) => {
        const before = await openFs(page);
        const a = await mid(grip(page, 0)); const b = await mid(grip(page, 2));
        await drag(page, a, b);
        await expect(ghost(page)).toHaveCount(1);
        await page.keyboard.press('Escape');
        await expect(ghost(page)).toHaveCount(0);
        await page.mouse.up();
        await expect(page.locator('#art-edit-view')).toHaveAttribute('data-art-mode', 'form');
        await expectSame(page, before);
    });

    test('一番上の本を画面の下の端まで引くと、一覧が送られて、見えていなかった行へ動かせる', async ({ page }) => {
        const before = await openFs(page, 12);
        const col = page.locator('#art-edit-view .art-col');
        await col.evaluate((e) => { e.scrollTop = 0; });
        const c = await col.boundingBox();
        const shown = await rows(page).evaluateAll((els, b) => els.filter((e) => e.getBoundingClientRect().top < b).length, c.y + c.height);
        const a = await mid(grip(page, 0));
        await drag(page, a, { x: a.x, y: Math.min(840, c.y + c.height - 8) });
        // 端まで送り切るのは待たず、見えていなかった最初の行が、次に指を止める高さ (500) より上へ来る所まで (送った量で決めると、行の境目に当たる)
        await expect.poll(async () => (await rows(page).nth(shown).boundingBox()).y, { timeout: 60_000 }).toBeLessThan(490);
        await page.mouse.move(a.x, 500, { steps: 2 }); // 端から離れると送りが止まる (下まで送り切っていても、ここは行の上)
        const mark = page.locator('#art-blocks [data-drop-zone]');
        await expect(mark).toHaveCount(1);
        const at = await mark.evaluate((e) => ({ n: [...document.querySelectorAll('#art-blocks .art-fs-row')].indexOf(e), zone: e.dataset.dropZone }));
        expect(at.n, `見えていた行は ${shown} 行`).toBeGreaterThanOrEqual(shown);
        await page.mouse.up();
        const to = at.zone === 'after' ? at.n : at.n - 1; // 元の行が抜けた分だけ前へ詰まる
        await expect.poll(() => ids(page)).toEqual(moved(before, 0, to));
        await expect(rows(page).nth(to)).toBeInViewport();
    });
});

test('キー: つまみに合わせて ↑↓・Alt+↑↓ で1つ動き、動かした後もその本のつまみに居る。端では何も起きない', async ({ page }) => {
    const before = await openFs(page);
    const title = await rows(page).nth(1).locator('.art-fs-ttl').textContent();
    await expect(grip(page, 1)).toHaveAccessibleName(`${title}を移動`);
    await grip(page, 1).focus();
    const at = async (order, n) => {
        expect(await ids(page)).toEqual(order);
        expect(await savedIds(page)).toEqual(order);
        await expect(grip(page, n)).toBeFocused();
    };
    await page.keyboard.press('ArrowDown');
    await at(moved(before, 1, 2), 2);
    await page.keyboard.press('Alt+ArrowDown');
    await at(moved(before, 1, 3), 3);
    await page.keyboard.press('ArrowDown'); // 末尾
    await at(moved(before, 1, 3), 3);
    await page.keyboard.press('Alt+ArrowUp');
    await at(moved(before, 1, 2), 2);
    await page.keyboard.press('ArrowUp');
    await at(before, 1);
    await page.keyboard.press('ArrowUp');
    await at(moved(before, 1, 0), 0);
    await page.keyboard.press('ArrowUp'); // 先頭
    await at(moved(before, 1, 0), 0);
    await undo(page).click();
    expect(await ids(page)).toEqual(before);
});

// イシュー#1205: 指を止めていても一覧は送られる。離すと、送る前に指の下に在った行へ落ちていた
test('下の端で止めて送られている途中に、止めたまま離すと、その時に指の下に見えている行の所に落ちる', async ({ page }) => {
    const before = await openFs(page, 9);
    const col = page.locator('#art-edit-view .art-col');
    await col.evaluate((e) => { e.scrollTop = 0; });
    const g = await mid(grip(page, 0));
    const b = await col.boundingBox();
    const y = Math.min(b.y + b.height, page.viewportSize().height) - 30;
    await page.mouse.move(g.x, g.y); await page.mouse.down();
    await page.mouse.move(g.x, y, { steps: 8 });
    // 行1つ分より多く送られた所で離す。行の位置を読む所と離す所を同じ1コマの中で行う
    const at = await page.evaluate(([px, py]) => new Promise((done) => {
        const box = document.querySelector('#art-edit-view .art-col');
        const tick = () => {
            if (box.scrollTop < 130) { requestAnimationFrame(tick); return; }
            const rs = [...document.querySelectorAll('#art-blocks .art-fs-row')];
            const n = rs.findIndex((r) => { const c = r.getBoundingClientRect(); return py >= c.top && py < c.bottom; });
            const c = n >= 0 && rs[n].getBoundingClientRect();
            document.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, pointerId: 1, clientX: px, clientY: py }));
            done({ n, after: n >= 0 && py >= c.top + c.height / 2 });
        };
        tick();
    }), [g.x, y]);
    await page.mouse.up();
    expect(at.n).toBeGreaterThan(0);
    await expect.poll(() => ids(page)).toEqual(moved(before, 0, at.after ? at.n : at.n - 1));
});
