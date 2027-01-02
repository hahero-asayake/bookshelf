// イシュー#1163 (設計書24 L-4): 記事の本棚ブロックの全画面 (art-fs) の、1冊の行・見出しの行・チェック・ひとことの欄。
//   形: 行の高さ105・段 20/28/36・見出しと各行のチェックの左端・「…」と欄の右端・押せる範囲の高さ44 (px は同じ実行の相手と比べる)
//   チェック: 記事に載せるか (show) だけが変わり、蔵書のひとこと・評価は残る
//   「…」: 先頭へ・上へ・下へ・末尾へ・ブロックから外す。Esc と枠外はメニューだけを閉じる。キーだけでも同じ
//   ［元に戻す］: 外す・動かす・並び順を揃える の後に1つだけ出て、本・並び・チェックが戻る。全画面を閉じると一緒に消える
//   ひとこと: 打ってすぐ描き直しても消えない・別の端末の変更が欄に出る・打っている途中の字と食い違えば衝突の箱で選ぶ
import { test, expect } from './helpers/test-base.js';
import { bootAppForTest } from './helpers/gate-setup.js';
import { createHubStateForTest, failHubWritesForTest, seedHubDataForTest, seedHubLoginForTest, mockHubForTest, waitForHubStartupForTest } from './helpers/gate-hub.js';
import { prepareOtherDeviceForTest, closeOtherDeviceForTest } from './helpers/gate-device.js';
import { addBlock, openArtSheet, closeArtSheet, fillArtTitle, getArtBlocks, enterArtEdit, openArtPublishFace, editArtBlockForSetup } from './helpers/art-editor.js';

const notesOf = (hub) => JSON.parse(hub.files.get('private/notes.json').content).notes || {};
const memoOf = (hub, asin) => (notesOf(hub)[asin] || {}).memo ?? '';
const box = (page, asin) => page.locator(`.art-fs-memo[data-asin="${asin}"]`);
const row = (page, asin) => page.locator('.art-fs-row', { has: box(page, asin) });
const ck = (scope, key) => scope.locator(`.art-fs-ck[data-show-key="${key}"]`);
const head = (page) => page.locator('#art-blocks .art-fs-bulk');
const menu = (page) => page.locator('#art-item-menu');
const item = (page, name) => menu(page).getByRole('menuitem', { name, exact: true });
const more = (scope) => scope.locator('.art-fs-more');
const ids = (page) => page.locator('.art-fs-row').evaluateAll((els) => els.map((e) => e.dataset.itemId));
const byId = (page, id) => page.locator(`.art-fs-row[data-item-id="${id}"]`);
const savedIds = (page) => getArtBlocks(page).then((bs) => bs.find((b) => b.type === 'shelf').items.map((it) => it.id));
const pick = async (page, scope, name) => { await more(scope).click(); await item(page, name).click(); await expect(menu(page)).toBeHidden(); };
const conflictDialog = (page) => page.locator('#sync-conflict-dialog');
const typeEnd = async (page, asin, s) => { await box(page, asin).press('End'); await box(page, asin).pressSequentially(s); };
const shows = (page, key) => getArtBlocks(page).then((bs) => bs.find((b) => b.type === 'shelf').items.map((it) => !!(it.show && it.show[key])));

/** 本を n 冊入れた本棚ブロックの全画面を開く。memo: 全冊に「元1」「元2」… を入れて保存先に届かせておく */
async function openFs(page, { n = 3, memo = false, rate = false } = {}) {
    const hub = createHubStateForTest();
    seedHubDataForTest(hub);
    if (rate) { // 全冊に評価4 を付けた蔵書から始める
        const books = JSON.parse(hub.files.get('private/library.json').content).books;
        hub.files.get('private/notes.json').content = JSON.stringify({ notes: Object.fromEntries(books.map((b) => [b.asin, { memo: '', rating: 4 }])) });
    }
    await seedHubLoginForTest(page, hub, { method: 'hub', library: false });
    await mockHubForTest(page, hub);
    await bootAppForTest(page);
    await waitForHubStartupForTest(page);
    // 混んだ機械で、［元に戻す］を押す前に8秒の知らせが消えないようにする (渡した長さは __toastMs に残す)
    await page.evaluate(() => { const t = window.toast; window.toast = (m, o = {}) => { window.__toastMs = o.duration; return t(m, o.action ? { ...o, duration: 60_000 } : o); }; });
    await page.evaluate(() => window.bookshelf.openPublishPagesModal());
    await page.click('#art-new');
    await fillArtTitle(page, '1163 の記事');
    await addBlock(page, 'shelf', 'first');
    await openArtSheet(page);
    const books = await page.locator('#art-drawer-list .art-drawer-item').count();
    for (let i = 0; i < n; i++) {
        await page.locator('#art-drawer-list .art-drawer-item').nth(i % books).click(); // 見本の冊数を超える分は、同じ本をもう1度入れる
        await expect(page.locator('.art-fs-memo')).toHaveCount(i + 1);
    }
    await closeArtSheet(page);
    await expect(page.locator('#art-drawer')).not.toHaveClass(/is-open/);
    const asins = await page.locator('.art-fs-memo').evaluateAll((els) => els.map((e) => e.dataset.asin));
    if (memo) {
        for (const [i, a] of asins.entries()) await box(page, a).fill(`元${i + 1}`);
        await expect.poll(() => asins.map((a) => memoOf(hub, a)), { timeout: 20_000 }).toEqual(asins.map((_, i) => `元${i + 1}`));
        await expect(page.locator('.status-checking')).toHaveCount(0);
    }
    return { hub, asins };
}

test.describe('形', () => {
    for (const width of [320, 360, 390, 1280]) {
        test(`幅${width}: 行の高さ・段・左右の端・押せる範囲`, async ({ page }) => {
            await page.setViewportSize({ width, height: 844 });
            await openFs(page);
            if (width <= 900) await expect(page.locator('#art-drawer')).not.toBeInViewport({ ratio: 0.01 }); // 下へ滑って消える間は、下の行に重なる
            const g = await page.evaluate(() => {
                const r = (el) => { const b = el.getBoundingClientRect(); return { l: b.left, r: b.right, t: b.top, b: b.bottom, w: b.width, h: b.height }; };
                // 押せる範囲は ::after で広げてある。角の少し内側を押すと、そのチェックに届く
                const hit = (c) => {
                    const b = c.getBoundingClientRect(), a = getComputedStyle(c, '::after'), v = (k) => parseFloat(a[k]);
                    const o = { l: b.left + v('left'), t: b.top + v('top'), w: v('width'), h: v('height') };
                    Object.assign(o, { r: o.l + o.w, b: o.t + o.h });
                    o.reach = [[o.l + 1, o.t + 1], [o.r - 1, o.t + 1], [o.l + 1, o.b - 1], [o.r - 1, o.b - 1]].every(([x, y]) => { const e = document.elementFromPoint(x, y); return !!e && e.closest('.art-fs-ck') === c; });
                    return o;
                };
                const one = (host) => Object.fromEntries(['shortMemo', 'rating'].map((k) => {
                    const c = host.querySelector(`.art-fs-ck[data-show-key="${k}"]`);
                    return [k, { hit: hit(c), box: r(c.querySelector('.art-fs-ck-box')) }];
                }));
                // 横に送れてしまう入れ物 (「…」の押せる範囲は見える形より4 右へ出る＝面の余白に収まる)
                const wide = [];
                for (let e = document.querySelector('.art-fs-list'); e; e = e.parentElement) {
                    if (/auto|scroll/.test(getComputedStyle(e).overflowX) && e.scrollWidth > e.clientWidth) wide.push(`${e.id || e.className}: ${e.scrollWidth - e.clientWidth}`);
                }
                return {
                    over: document.documentElement.scrollWidth - innerWidth, wide,
                    bulk: r(document.querySelector('.art-fs-bulk')), lbl: r(document.querySelector('.art-fs-bulk-lbl')), lblIn: document.querySelector('.art-fs-bulk-lbl').scrollWidth,
                    head: one(document.querySelector('.art-fs-bulk')),
                    rows: [...document.querySelectorAll('.art-fs-row')].map((x) => ({
                        row: r(x), t: r(x.querySelector('.art-fs-t')), l2: r(x.querySelector('.art-fs-l2')), inp: r(x.querySelector('.art-fs-memo')),
                        grip: r(x.querySelector('.art-fs-grip')), more: r(x.querySelector('.art-fs-more')), ck: one(x),
                        font: getComputedStyle(x.querySelector('.art-fs-memo')).fontSize, au: getComputedStyle(x.querySelector('.art-fs-au')).visibility,
                    })),
                };
            });
            const near = (a, b, what) => expect.soft(Math.abs(a - b), `${what}: ${a} と ${b}`).toBeLessThanOrEqual(1);
            expect(g.over).toBeLessThanOrEqual(0);
            expect(g.wide).toEqual([]);
            expect(g.rows).toHaveLength(3);
            near(g.bulk.h, 44, '見出しの行の高さ');
            expect.soft(g.lblIn, '見出しの字が入る').toBeLessThanOrEqual(Math.ceil(g.lbl.w));
            for (const x of g.rows) {
                near(x.row.h, 105, '行の高さ');
                near(x.t.h, 20, '段1'); near(x.l2.h, 28, '段2'); near(x.inp.h, 36, '段3');
                near(x.l2.t - x.t.b, 2, '段の間'); near(x.inp.t - x.l2.b, 2, '段の間');
                near(x.grip.w, 24, 'つまみの幅'); near(x.grip.h, 88, 'つまみの高さ');
                near(x.more.r, x.inp.r, '「…」と欄の右端');
                expect.soft(x.font).toBe('16px');
                expect.soft(x.au).toBe(width < 360 ? 'hidden' : 'visible');
                for (const k of ['shortMemo', 'rating']) {
                    near(x.ck[k].box.l, g.head[k].box.l, `${k} の左端 (見出しと行)`);
                    near(x.ck[k].box.w, 20, 'チェックの四角');
                    near(x.ck[k].hit.h, 44, '押せる範囲の高さ');
                    expect.soft([x.ck[k].hit.reach, g.head[k].hit.reach], '押せる範囲の4つの角が、そのチェックに届く').toEqual([true, true]);
                    near(g.head[k].hit.h, 44, '押せる範囲の高さ (見出し)');
                    expect.soft(x.ck[k].hit.b, '押せる範囲は欄に掛からない').toBeLessThanOrEqual(x.inp.t + 0.5);
                }
                expect.soft(x.ck.shortMemo.hit.r, '押せる範囲が隣と重ならない').toBeLessThanOrEqual(x.ck.rating.hit.l + 0.1);
                near(x.more.l - 4 - x.ck.rating.hit.r, 2, '「…」の押せる範囲との間');
            }
        });
    }
});

test('チェック: 入・切・混ざった時が動き、外しても蔵書のひとことと評価は残る', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    const { hub, asins } = await openFs(page, { memo: true });
    const before = JSON.stringify(asins.map((a) => notesOf(hub)[a]));
    await expect(ck(head(page), 'shortMemo')).toHaveAttribute('aria-checked', 'false');
    await ck(head(page), 'shortMemo').click();
    await expect(ck(head(page), 'shortMemo')).toHaveAttribute('aria-checked', 'true');
    expect(await shows(page, 'shortMemo')).toEqual([true, true, true]);
    await ck(row(page, asins[0]), 'shortMemo').click();
    await expect(ck(row(page, asins[0]), 'shortMemo')).toHaveAttribute('aria-checked', 'false');
    await expect(ck(head(page), 'shortMemo')).toHaveAttribute('aria-checked', 'mixed');
    await ck(head(page), 'shortMemo').click(); // 混ざっている時は全部入
    expect(await shows(page, 'shortMemo')).toEqual([true, true, true]);
    await ck(head(page), 'shortMemo').click(); // 全部入なら全部切
    expect(await shows(page, 'shortMemo')).toEqual([false, false, false]);
    await ck(head(page), 'rating').click();
    await ck(head(page), 'rating').click();
    expect(await shows(page, 'rating')).toEqual([false, false, false]);
    // キーで押すと、描き直した後も同じチェックに居る
    await ck(row(page, asins[1]), 'rating').focus();
    await page.keyboard.press('Space');
    await expect(ck(row(page, asins[1]), 'rating')).toHaveAttribute('aria-checked', 'true');
    await expect(ck(row(page, asins[1]), 'rating')).toBeFocused();
    await expect(page.locator('.art-fs-memo').first()).toHaveValue('元1');
    expect(JSON.stringify(asins.map((a) => notesOf(hub)[a]))).toBe(before);
});

test.describe('「…」のメニュー', () => {
    for (const width of [390, 1280]) {
        test(`幅${width}: ボタンのすぐ下に出て、項目は高さ40・右端がボタンとそろう`, async ({ page }) => {
            await page.setViewportSize({ width, height: 844 });
            const { asins } = await openFs(page);
            await more(row(page, asins[1])).click();
            await expect(menu(page)).toBeVisible();
            expect(await menu(page).getByRole('menuitem').allInnerTexts()).toEqual(['先頭へ移動', '上へ移動', '下へ移動', '末尾へ移動', 'ブロックから外す']);
            const [m, b] = [await menu(page).boundingBox(), await more(row(page, asins[1])).boundingBox()];
            expect(Math.abs(m.y - (b.y + b.height) - 4)).toBeLessThanOrEqual(1);
            expect(Math.abs(m.x + m.width - (b.x + b.width))).toBeLessThanOrEqual(1);
            for (const it of await menu(page).getByRole('menuitem').all()) expect((await it.boundingBox()).height).toBe(40);
        });
    }

    test('20冊の20冊目を、「…」→「先頭へ移動」の2回で先頭へ動かせる。動かした本の行が見える', async ({ page }) => {
        await page.setViewportSize({ width: 390, height: 844 });
        await openFs(page, { n: 20 });
        const before = await ids(page);
        const last = byId(page, before[19]);
        await more(last).click();
        await item(page, '先頭へ移動').click();
        await expect.poll(() => ids(page)).toEqual([before[19], ...before.slice(0, 19)]);
        expect(await savedIds(page)).toEqual(await ids(page));
        await expect(last).toBeInViewport({ ratio: 0.99 });
        await pick(page, last, '末尾へ移動');
        expect(await ids(page)).toEqual(before);
        await expect(last).toBeInViewport({ ratio: 0.99 });
    });

    test('上へ・下へ・末尾へ・外す。端の本は動かせない向きが押せない', async ({ page }) => {
        await page.setViewportSize({ width: 390, height: 844 });
        const { hub, asins } = await openFs(page, { memo: true });
        const [a, b, c] = await ids(page);
        const off = () => menu(page).locator('[aria-disabled="true"]').allInnerTexts();
        await more(byId(page, a)).click();
        expect(await off()).toEqual(['先頭へ移動', '上へ移動']);
        await item(page, '上へ移動').click({ force: true }); // 押しても何も起きない
        await expect(menu(page)).toBeVisible();
        expect(await ids(page)).toEqual([a, b, c]);
        await item(page, '下へ移動').click();
        expect(await ids(page)).toEqual([b, a, c]);
        await more(byId(page, a)).click();
        expect(await off()).toEqual([]);
        await item(page, '上へ移動').click();
        expect(await ids(page)).toEqual([a, b, c]);
        await pick(page, byId(page, a), '末尾へ移動');
        expect(await ids(page)).toEqual([b, c, a]);
        await more(byId(page, a)).click();
        expect(await off()).toEqual(['下へ移動', '末尾へ移動']);
        await item(page, 'ブロックから外す').click();
        expect(await ids(page)).toEqual([b, c]);
        expect(await savedIds(page)).toEqual([b, c]);
        await expect(page.locator('.art-fs-sec')).toHaveText('本（2冊）');
        expect(memoOf(hub, asins[0]), '蔵書のひとことは残る').toBe('元1');
        await pick(page, byId(page, c), 'ブロックから外す');
        await more(byId(page, b)).click(); // 1冊だけの時は、どの向きも押せない
        expect(await off()).toHaveLength(4);
        await item(page, 'ブロックから外す').click();
        await expect(page.locator('.art-fs-row')).toHaveCount(0);
        await expect(page.locator('#art-blocks .art-fs-add')).toBeFocused();
    });

    test('Esc・外の押し・もう1度「…」はメニューだけを閉じ、全画面は閉じない。別の行の「…」は1回で開く', async ({ page }) => {
        const { asins: [a, b] } = await openFs(page);
        const shut = async () => {
            await expect(menu(page)).toBeHidden();
            await expect(page.locator('.art-fs-more[aria-expanded="true"]')).toHaveCount(0);
            await expect(page.locator('#art-edit-view')).toHaveAttribute('data-art-mode', 'form');
        };
        await more(row(page, a)).click();
        await expect(more(row(page, a))).toHaveAttribute('aria-expanded', 'true');
        await page.keyboard.press('Escape');
        await shut();
        await expect(more(row(page, a))).toBeFocused();
        await more(row(page, a)).click();
        await page.locator('.art-fs-sec').click();
        await shut();
        await expect(more(row(page, a))).toBeFocused();
        await more(row(page, a)).click();
        await more(row(page, a)).click();
        await shut();
        await more(row(page, b)).click(); // a の「…」は上に在るので、メニューに隠れない
        await more(row(page, a)).click();
        await expect(menu(page)).toBeVisible();
        await expect(more(row(page, a))).toHaveAttribute('aria-expanded', 'true');
        await expect(more(row(page, b))).toHaveAttribute('aria-expanded', 'false');
        await page.keyboard.press('Escape');
        await shut();
        await page.keyboard.press('Escape'); // 閉じた後の Esc は今どおり全画面を閉じる
        await expect(page.locator('#art-edit-view')).toHaveAttribute('data-art-mode', 'edit');
    });

    test('開いたまま「戻る」を押すと、メニューも残らず閉じる', async ({ page }) => {
        const { asins: [a] } = await openFs(page);
        await more(row(page, a)).click();
        await expect(menu(page)).toBeVisible();
        await page.goBack();
        await expect(menu(page)).toBeHidden();
        await expect(page.locator('#art-edit-view')).toHaveAttribute('data-art-mode', 'edit');
    });

    test('キーだけで動かす・外す。動かした後も同じ本の「…」に居る', async ({ page }) => {
        await openFs(page);
        const [a, b, c] = await ids(page);
        await more(byId(page, a)).focus();
        await page.keyboard.press('Enter');
        await expect(item(page, '先頭へ移動')).toBeFocused();
        await page.keyboard.press('ArrowDown');
        await page.keyboard.press('ArrowDown');
        await expect(item(page, '下へ移動')).toBeFocused();
        await page.keyboard.press('Enter');
        expect(await ids(page)).toEqual([b, a, c]);
        await expect(more(byId(page, a))).toBeFocused();
        await page.keyboard.press('Space');
        await expect(item(page, '先頭へ移動')).toBeFocused();
        await page.keyboard.press('End');
        await expect(item(page, 'ブロックから外す')).toBeFocused();
        await page.keyboard.press('Enter');
        expect(await ids(page)).toEqual([b, c]);
        await expect(more(byId(page, c)), '外した後は、その位置に来た本').toBeFocused();
        await page.keyboard.press('Enter');
        await expect(item(page, '先頭へ移動')).toBeFocused();
        await page.keyboard.press('Tab');
        await expect(menu(page)).toBeHidden();
        await expect(more(byId(page, c))).toBeFocused();
    });
});

const OPS = {
    '「…」の「下へ移動」': (page, a) => pick(page, row(page, a), '下へ移動'),
    'ほかの行の「ブロックから外す」': (page) => pick(page, page.locator('.art-fs-row').nth(1), 'ブロックから外す'),
    '同じ行のチェック「評価」': (page, a) => ck(row(page, a), 'rating').click(),
    '見出しの「評価」': (page) => ck(head(page), 'rating').click(),
    '並び順を揃える': async (page) => { await page.locator('.art-fs-sort-btn').click(); await page.locator('.art-fs-sort-opt[data-sort="title"]').click(); },
    '本の追加': async (page) => {
        await page.locator('#art-blocks .art-shelf-add').click();
        await page.locator('#art-drawer-list .art-drawer-item').nth(3).click();
        await expect(page.locator('.art-fs-memo')).toHaveCount(4);
        await closeArtSheet(page);
        await expect(page.locator('#art-drawer')).not.toHaveClass(/is-open/);
    },
};
for (const [how, op] of Object.entries(OPS)) {
    test(`ひとこと: 打ってすぐ「${how}」で描き直しても、打った字が欄と保存データに残る`, async ({ page }) => {
        const { hub, asins: [a] } = await openFs(page, { memo: true });
        // 混んだ機械でも「まだ保存していない間に描き直す」順になるように、ひとことの保存の予約 (300ms) だけを延ばす
        await page.evaluate(() => { const t = window.setTimeout; window.setTimeout = (f, ms, ...r) => t(f, ms === 300 && String(f).includes('_artSettlePendingMemos') ? 4000 : ms, ...r); });
        // 最初に押した瞬間に、打った字がまだ保存データに無かった事も見る (在れば、この試験は何も見ていない)
        await page.evaluate(() => document.addEventListener('click', () => {
            if (window.__pend === undefined) window.__pend = !localStorage.getItem('virtualBookshelf_userData').includes('元1X');
        }, { capture: true }));
        await typeEnd(page, a, 'X');
        await op(page, a);
        await expect(box(page, a)).toHaveValue('元1X');
        expect(await page.evaluate(() => window.__pend)).toBe(true);
        await typeEnd(page, a, 'Y');
        await expect(box(page, a)).toHaveValue('元1XY');
        await expect.poll(() => memoOf(hub, a), { timeout: 15_000 }).toBe('元1XY');
    });
}

// 記事に載る形 (本・並び・チェック)。id も見る＝戻した後が元の本そのもの
const shelfOf = (page) => getArtBlocks(page).then((bs) => bs.find((b) => b.type === 'shelf').items.map((it) => ({ id: it.id, order: it.order, show: it.show })));
const undoToast = (page, text) => page.locator('#toast-container .toast', { hasText: text });
const undo = (page, text) => undoToast(page, text).getByRole('button', { name: '元に戻す' });
const titleOf = (page, asin) => row(page, asin).locator('.art-fs-ttl').innerText();
const sortBy = async (page, key) => { await page.locator('.art-fs-sort-btn').click(); await page.locator(`.art-fs-sort-opt[data-sort="${key}"]`).click(); };
const mode = (page, m) => expect(page.locator('#art-edit-view')).toHaveAttribute('data-art-mode', m);

test.describe('［元に戻す］', () => {
    test.use({ viewport: { width: 390, height: 844 } });
    const UNDO = {
        '外す': { op: (page, a) => pick(page, row(page, a), 'ブロックから外す'), text: (t) => `「${t}」を外しました。` },
        '動かす': { op: (page, a) => pick(page, row(page, a), '末尾へ移動'), text: () => '本を移動しました。' },
        '並び順を揃える': { op: (page) => sortBy(page, 'title'), text: () => '並び順をタイトル順に変更しました。' },
    };
    for (const [how, { op, text }] of Object.entries(UNDO)) {
        test(`${how}: 本・並び・チェックが戻り、その間に打ったひとことは残る`, async ({ page }) => {
            const { hub, asins } = await openFs(page, { memo: true });
            const [a, b] = asins;
            await ck(row(page, a), 'shortMemo').click();
            await ck(row(page, b), 'rating').click();
            if (how === '並び順を揃える') { // 題の順と違う並びから始める (同じだと、戻った事を見ていない)
                await sortBy(page, 'title');
                await pick(page, page.locator('.art-fs-row').first(), '末尾へ移動');
            }
            const title = await titleOf(page, a);
            const before = await shelfOf(page);
            await op(page, a);
            await expect(undoToast(page, text(title))).toBeVisible();
            expect(await page.evaluate(() => window.__toastMs)).toBe(8000);
            expect(await shelfOf(page)).not.toEqual(before);
            await typeEnd(page, b, 'X'); // 知らせが出ている間に打つ
            await undo(page, text(title)).click();
            expect(await shelfOf(page)).toEqual(before);
            expect(await ids(page)).toEqual(before.map((it) => it.id));
            await expect(ck(row(page, a), 'shortMemo')).toHaveAttribute('aria-checked', 'true');
            await expect(ck(row(page, b), 'rating')).toHaveAttribute('aria-checked', 'true');
            await expect(undoToast(page, text(title))).toHaveCount(0);
            await expect(box(page, b)).toHaveValue('元2X');
            await typeEnd(page, b, 'Y');
            await expect.poll(() => asins.map((x) => memoOf(hub, x)), { timeout: 15_000 }).toEqual(['元1', '元2XY', '元3']);
        });
    }

    test('知らせは1つだけで、戻るのは最後の操作。操作の後に足した本は消えない', async ({ page }) => {
        await openFs(page);
        const [a, b, c] = await ids(page);
        await pick(page, byId(page, a), '末尾へ移動');
        await expect(undoToast(page, '本を移動しました。')).toBeVisible();
        await pick(page, byId(page, b), 'ブロックから外す');
        await expect(undoToast(page, 'を外しました。')).toBeVisible();
        await expect(page.locator('#toast-container .toast-action')).toHaveCount(1);
        await page.locator('#art-blocks .art-shelf-add').click();
        await page.locator('#art-drawer-list .art-drawer-item').first().click(); // 下の方の本は、知らせが重なって押せない
        await expect(page.locator('.art-fs-row')).toHaveCount(3);
        const added = (await ids(page))[2];
        await closeArtSheet(page);
        await expect(page.locator('#art-drawer')).not.toHaveClass(/is-open/);
        await undo(page, 'を外しました。').click();
        expect(await ids(page)).toEqual([b, c, a, added]);
        await expect(more(byId(page, b)), 'フォーカスは戻した本へ').toBeFocused();
    });

    test('「見出しのチェック」の［元に戻す］も、チェックだけを戻す', async ({ page }) => {
        const { asins: [a] } = await openFs(page);
        await ck(row(page, a), 'rating').click();
        const before = await shelfOf(page);
        await ck(head(page), 'rating').click();
        await undo(page, '3冊に適用しました').click();
        expect(await shelfOf(page)).toEqual(before);
        await expect(ck(head(page), 'rating')).toHaveAttribute('aria-checked', 'mixed');
    });

    for (const how of ['完了', 'キャンセル']) {
        test(`「${how}」で閉じると、知らせも一緒に消える`, async ({ page }) => {
            await openFs(page);
            await page.locator('#art-fs-done').click();
            await mode(page, 'edit');
            const blk = (await getArtBlocks(page)).find((x) => x.type === 'shelf');
            await editArtBlockForSetup(page, blk.id);
            const before = await shelfOf(page);
            await pick(page, byId(page, before[0].id), 'ブロックから外す');
            await expect(undoToast(page, 'を外しました。')).toBeVisible();
            if (how === '完了') await page.locator('#art-fs-done').click();
            else {
                await page.locator('#art-fs-cancel').click();
                await page.getByRole('button', { name: '編集を続ける' }).click();
                await expect(undoToast(page, 'を外しました。'), '閉じなかった時は残る').toBeVisible();
                await page.locator('#art-fs-cancel').click();
                await page.getByRole('button', { name: '変更を破棄' }).click();
            }
            await mode(page, 'edit');
            await expect(page.locator('#toast-container .toast-action')).toHaveCount(0);
            if (how === 'キャンセル') expect(await shelfOf(page)).toEqual(before);
            else expect((await shelfOf(page)).map((it) => it.id)).toEqual(before.slice(1).map((it) => it.id));
        });
    }

    test('「キャンセル」で、開いた時の本・並び・チェックに戻る', async ({ page }) => {
        const { asins: [a, b, c] } = await openFs(page);
        await ck(row(page, a), 'shortMemo').click();
        await page.locator('#art-fs-done').click();
        await mode(page, 'edit');
        const before = await shelfOf(page);
        await editArtBlockForSetup(page, (await getArtBlocks(page)).find((x) => x.type === 'shelf').id);
        await pick(page, row(page, a), '末尾へ移動');
        await pick(page, row(page, b), 'ブロックから外す');
        await sortBy(page, 'title');
        await ck(row(page, c), 'rating').click();
        await ck(head(page), 'shortMemo').click();
        await page.locator('#art-fs-cancel').click();
        await page.getByRole('button', { name: '変更を破棄' }).click();
        await mode(page, 'edit');
        expect(await shelfOf(page)).toEqual(before);
    });

    test('公開の面のタグの ×: 外した知らせの［元に戻す］で元の位置へ戻る', async ({ page }) => {
        // タグの入力欄は、切り替え artTagRow が '0' の前の形にだけ在る
        const hub = createHubStateForTest();
        seedHubDataForTest(hub);
        await seedHubLoginForTest(page, hub, { method: 'hub', library: false });
        await mockHubForTest(page, hub);
        await page.addInitScript(() => { localStorage.setItem('bookshelf.flag.artTagRow', '0'); localStorage.setItem('bookshelf.flag.artFinish', '0'); });
        await bootAppForTest(page);
        await waitForHubStartupForTest(page);
        await page.evaluate(() => window.bookshelf.openPublishPagesModal());
        await page.click('#art-new');
        await enterArtEdit(page);
        await openArtPublishFace(page);
        for (const t of ['赤', '青', '緑']) { await page.locator('#art-tag-input').fill(t); await page.locator('#art-tag-input').press('Enter'); }
        const tags = page.locator('#art-tags .art-tag');
        await expect(tags).toHaveText([/^赤/, /^青/, /^緑/]);
        await tags.nth(1).locator('.art-tag-x').click();
        await expect(tags).toHaveText([/^赤/, /^緑/]);
        await undo(page, '「青」を外しました。').click();
        await expect(tags).toHaveText([/^赤/, /^青/, /^緑/]);
        await expect(undoToast(page, '「青」を外しました。')).toHaveCount(0);
    });
});

test('チェックを外して「完了」の後も、保存データに蔵書のひとことと評価が残る', async ({ page }) => {
    const { hub, asins } = await openFs(page, { memo: true, rate: true });
    const before = asins.map((a) => notesOf(hub)[a]);
    expect(before.map((n) => [n.memo, n.rating])).toEqual([['元1', 4], ['元2', 4], ['元3', 4]]);
    for (const key of ['shortMemo', 'rating']) { await ck(head(page), key).click(); await ck(head(page), key).click(); }
    expect([await shows(page, 'shortMemo'), await shows(page, 'rating')].flat()).toEqual(Array(6).fill(false));
    await typeEnd(page, asins[2], 'X'); // 保存をもう1回走らせて、残っている事を見る
    await page.locator('#art-fs-done').click();
    await mode(page, 'edit');
    await expect.poll(() => memoOf(hub, asins[2]), { timeout: 15_000 }).toBe('元3X');
    expect(asins.map((a) => notesOf(hub)[a].rating)).toEqual([4, 4, 4]);
    expect(asins.slice(0, 2).map((a) => memoOf(hub, a))).toEqual(['元1', '元2']);
});

for (const how of ['完了', 'キャンセル', 'その行を外す']) {
    test(`ひとこと: 打ってすぐ「${how}」でも、打った字が蔵書に残る`, async ({ page }) => {
        const { hub, asins: [a] } = await openFs(page, { memo: true });
        await typeEnd(page, a, 'X');
        if (how === 'その行を外す') {
            await pick(page, row(page, a), 'ブロックから外す');
            await undo(page, 'を外しました。').click();
            await expect(box(page, a)).toHaveValue('元1X');
        } else {
            await page.locator(how === '完了' ? '#art-fs-done' : '#art-fs-cancel').click();
            if (how === 'キャンセル') await page.getByRole('button', { name: '変更を破棄' }).click(); // 本を足してあるので聞かれる
            await mode(page, 'edit');
        }
        await expect.poll(() => memoOf(hub, a), { timeout: 15_000 }).toBe('元1X');
    });
}

test.describe('「保存済み」', () => {
    const saved = (page, asin) => row(page, asin).locator('.art-fs-saved');
    test('保存が終わったら打った欄の右端に出て、次に打つと消える。描き直しても残り、開き直すと出ない', async ({ page }) => {
        await page.setViewportSize({ width: 390, height: 844 });
        const { asins: [a, b] } = await openFs(page);
        await expect(page.locator('.art-fs-saved:visible')).toHaveCount(0);
        await box(page, a).fill('とても長いひとことを欄の幅より長く書いて、末尾が隠れないかを見る');
        await expect(saved(page, a)).toBeVisible();
        await expect(saved(page, a)).toHaveText('保存済み');
        await expect(saved(page, b)).toBeHidden();
        const g = await row(page, a).evaluate((el) => {
            const [i, s] = [el.querySelector('.art-fs-memo'), el.querySelector('.art-fs-saved')];
            const [ib, sb] = [i.getBoundingClientRect(), s.getBoundingClientRect()];
            return { right: ib.right - sb.right, top: sb.top - ib.top, bottom: ib.bottom - sb.bottom, pad: parseFloat(getComputedStyle(i).paddingRight), w: sb.width, size: getComputedStyle(s).fontSize, end: i.scrollWidth - i.clientWidth - i.scrollLeft };
        });
        expect(g).toMatchObject({ right: 10, top: 1, bottom: 1, size: '12px' });
        expect(g.pad, '字は「保存済み」の下まで続かない').toBeGreaterThanOrEqual(g.w + g.right);
        expect(Math.abs(g.end), '打っている末尾が見える').toBeLessThanOrEqual(1);
        await ck(row(page, a), 'rating').click();
        await expect(saved(page, a)).toBeVisible();
        await box(page, a).press('End');
        // 押した瞬間に消える (次の保存でまた出るので、打った直後の形を見る)
        await page.evaluate((x) => { const i = document.querySelector(`.art-fs-memo[data-asin="${x}"]`); i.addEventListener('input', () => { window.__savedOnType = getComputedStyle(i.parentElement.querySelector('.art-fs-saved')).display; }); }, a);
        await page.keyboard.type('Y');
        expect(await page.evaluate(() => window.__savedOnType)).toBe('none');
        await expect(saved(page, a)).toBeVisible();
        await page.locator('#art-fs-done').click();
        await mode(page, 'edit');
        await editArtBlockForSetup(page, (await getArtBlocks(page)).find((x) => x.type === 'shelf').id);
        await expect(box(page, a)).toBeVisible();
        await expect(page.locator('.art-fs-saved:visible')).toHaveCount(0);
    });

    test('保存先へ書けない間は出さない', async ({ page }) => {
        const { hub, asins: [a, b] } = await openFs(page);
        failHubWritesForTest(hub);
        await box(page, a).fill('一つ目');
        await expect(page.locator('#app-status-bar [data-sync-failure]')).toBeAttached({ timeout: 15_000 });
        await expect(saved(page, a), '送れなかったら引っ込める').toBeHidden();
        await box(page, b).fill('二つ目');
        await expect.poll(() => page.evaluate(() => localStorage.getItem('virtualBookshelf_userData').includes('二つ目'))).toBe(true);
        await expect(saved(page, b)).toBeHidden();
        hub.failWrites = false;
        await page.locator('#app-status-bar [data-status-action="retry-sync"]').dispatchEvent('click');
        await expect.poll(() => [a, b].map((x) => memoOf(hub, x)), { timeout: 15_000 }).toEqual(['一つ目', '二つ目']);
        await expect(saved(page, b), '送り直せたら出る').toBeVisible();
    });
});

test('ひとこと: 同じ本を2行に置いた時は、片方に打つともう片方の欄も同じ字になる', async ({ page }) => {
    const { hub, asins: [a] } = await openFs(page, { n: 1, memo: true });
    await page.locator('#art-blocks .art-shelf-add').click();
    await page.locator('#art-drawer-list .art-drawer-item').nth(0).click();
    await expect(box(page, a)).toHaveCount(2);
    await closeArtSheet(page);
    await expect(page.locator('#art-drawer')).not.toHaveClass(/is-open/);
    await box(page, a).first().press('End');
    await box(page, a).first().pressSequentially('X');
    await expect(box(page, a).last()).toHaveValue('元1X');
    await box(page, a).last().press('End');
    await box(page, a).last().pressSequentially('Y');
    await expect.poll(() => memoOf(hub, a), { timeout: 15_000 }).toBe('元1XY');
});

test.describe('別の端末 (ハブ)', () => {
    test.use({ viewport: { width: 1280, height: 900 } });
    test.describe.configure({ timeout: 90_000 });

    /** 相手の端末が、本の詳細の欄で asin のひとことを直して保存先に届かせる */
    async function otherWrites(page, hub, asin, text) {
        const other = await prepareOtherDeviceForTest(page, hub);
        await other.goto('index.html');
        await expect(other.locator('#loading')).toBeHidden({ timeout: 15_000 });
        await waitForHubStartupForTest(other);
        const title = await row(page, asin).locator('.art-fs-ttl').innerText();
        await other.getByRole('button', { name: title, exact: true }).first().click();
        await other.locator('.note-textarea[data-scope="all"]:visible').first().fill(text);
        await expect.poll(() => memoOf(hub, asin), { timeout: 20_000 }).toBe(text);
        return other;
    }
    /** 次の保存の書き込みを、open() を呼ぶまで保存先の手前で止める */
    async function holdNextSave(page) {
        let open; let arrived;
        const gate = new Promise((r) => { open = r; });
        const reached = new Promise((r) => { arrived = r; });
        await page.route('**/data/batch*', async (route) => {
            if (route.request().method() !== 'GET') { arrived(); await gate; }
            await route.fallback();
        });
        return { open, reached };
    }

    test('ほかの行に打つと相手の字が欄に出て、そこへ1字打っても相手の字が残る', async ({ page }) => {
        const { hub, asins: [a, b] } = await openFs(page, { memo: true });
        const other = await otherWrites(page, hub, a, '相手の字');
        await typeEnd(page, b, 'X');
        await expect(box(page, a)).toHaveValue('相手の字', { timeout: 15_000 });
        await expect(box(page, b)).toHaveValue('元2X');
        await typeEnd(page, a, 'Y');
        await expect.poll(() => memoOf(hub, a), { timeout: 15_000 }).toBe('相手の字Y');
        expect(memoOf(hub, b)).toBe('元2X');
        await expect(conflictDialog(page)).toHaveCount(0);
        await closeOtherDeviceForTest(other);
    });

    test('カーソルが在るだけの欄も相手の字になり、カーソルは欄に残る', async ({ page }) => {
        const { hub, asins: [a, b] } = await openFs(page, { memo: true });
        const other = await otherWrites(page, hub, a, '相手の字');
        await typeEnd(page, b, 'X');
        await box(page, a).focus();
        await box(page, a).press('End');
        await expect(box(page, a)).toHaveValue('相手の字', { timeout: 15_000 });
        await expect(box(page, a)).toBeFocused();
        await page.keyboard.type('Y'); // カーソルは末尾のまま
        await expect(box(page, a)).toHaveValue('相手の字Y');
        await expect.poll(() => memoOf(hub, a), { timeout: 15_000 }).toBe('相手の字Y');
        await closeOtherDeviceForTest(other);
    });

    test('保存の途中に打った字は置き換えず、衝突の箱で選ぶ', async ({ page }) => {
        const { hub, asins: [a, b] } = await openFs(page, { memo: true });
        const other = await otherWrites(page, hub, a, '相手の字');
        const save = await holdNextSave(page);
        await typeEnd(page, b, 'X');
        await save.reached;
        await typeEnd(page, a, 'Y');
        await expect.poll(() => page.evaluate(() => localStorage.getItem('virtualBookshelf_userData').includes('元1Y'))).toBe(true); // 300ms の予約は済んだ後
        save.open();
        await expect(conflictDialog(page)).toBeVisible({ timeout: 15_000 });
        await expect(box(page, a)).toHaveValue('元1Y');
        expect(memoOf(hub, a), '選ぶまで相手の字は上書きしない').toBe('相手の字');
        await closeOtherDeviceForTest(other);
    });

    test('日本語の変換の途中は箱を出さず、変換が終わったら衝突の箱で選ぶ', async ({ page, browserName }) => {
        test.skip(browserName !== 'chromium', '変換の途中を作る口 (Input.imeSetComposition) が chromium だけに在る');
        const { hub, asins: [a, b] } = await openFs(page, { memo: true });
        const other = await otherWrites(page, hub, a, '相手の字');
        const save = await holdNextSave(page);
        await typeEnd(page, b, 'X');
        await save.reached;
        await box(page, a).press('End');
        const cdp = await page.context().newCDPSession(page);
        await cdp.send('Input.imeSetComposition', { text: 'かん', selectionStart: 2, selectionEnd: 2 });
        await expect(box(page, a)).toHaveValue('元1かん');
        save.open();
        await expect.poll(() => page.evaluate(() => !!localStorage.getItem('virtualBookshelf_syncConflict')), { timeout: 15_000 }).toBe(true);
        await page.waitForTimeout(1500); // 変換中に次の保存が来ても箱は出ない
        await expect(conflictDialog(page)).toHaveCount(0);
        await expect(box(page, a)).toHaveValue('元1かん');
        await cdp.send('Input.insertText', { text: '感' });
        await expect(conflictDialog(page)).toBeVisible({ timeout: 5_000 });
        await expect(box(page, a)).toHaveValue('元1感');
        expect(memoOf(hub, a)).toBe('相手の字');
        await closeOtherDeviceForTest(other);
    });
});
