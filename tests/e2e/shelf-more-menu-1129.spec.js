// イシュー#1129: 本棚の画面の右上の「…」(設計書24 K-4・ADR-270 決定4)。中身・閉じ方・手動で足した本の行き先・頭の寸法。
// chromium と webkit (iPhone 相当) の両方で流す。
import { test, expect } from './helpers/test-base.js';
import { bootWithPluginStore } from './helpers/plugin-store.js';
import { openDrawer } from './helpers/nav.js';

const asin = (i) => `B0SM${String(i).padStart(6, '0')}`;
const BOOKS = Array.from({ length: 12 }, (_, i) => ({
    asin: asin(i), title: `見本の本 ${i}`, authors: `著者 ${i % 3}`, acquiredTime: 1735657200000 + i * 1000,
    readStatus: 'UNKNOWN', productImage: '', source: 'fixture', addedDate: 1700000000000,
}));
const LONG = '引っ越しの前の夜に段ボール箱から出てきた本をもう一度だけ読むための本棚その一'.padEnd(40, '冊').slice(0, 40);
const SHELVES = [
    { internalId: 'psall001', slug: 'all', name: 'すべて', isSpecial: true },
    { internalId: 'sm1129a', slug: 'novel', name: '小説', parent: 'psall001' },
    { internalId: 'sm1129b', slug: 'jp', name: '日本の小説', parent: 'sm1129a' },
    { internalId: 'sm1129c', slug: 'mid', name: '海外の小説', parent: 'sm1129a' },
    { internalId: 'sm1129d', slug: 'long', name: LONG, parent: 'sm1129a' },
    { internalId: 'sm1129e', slug: 'work', name: '仕事', parent: 'psall001' },
];
const files = {
    'private/bookshelves.json': JSON.stringify({ bookshelves: SHELVES }),
    'private/bookshelves/novel.json': JSON.stringify({ books: BOOKS.slice(0, 4).map((b) => b.asin) }),
    'private/bookshelves/jp.json': JSON.stringify({ books: BOOKS.slice(0, 2).map((b) => b.asin) }),
    'private/bookshelves/mid.json': JSON.stringify({ books: [asin(2)] }),
    'private/bookshelves/long.json': JSON.stringify({ books: [asin(3)] }),
    'private/bookshelves/work.json': JSON.stringify({ books: [asin(5)] }),
    'private/notes.json': JSON.stringify({ notes: { [asin(1)]: { rating: 5, ratedAt: '2026-12-01T00:00:00.000Z' } } }),
};
const PHONE = { width: 390, height: 844 };
const DESK = { width: 1280, height: 800 };
// スマホ (端末の名乗りで決まる。幅ではない) の［本を取り込む］は、設定の「蔵書」だけに在る (イシュー#1180・ADR-280)
const onPhone = (page) => page.evaluate(() => /iPhone|iPad|iPod|Android/.test(navigator.userAgent));

const more = (page) => page.locator('#shelf-more');
const menu = (page) => page.locator('#shelf-more-menu');
const items = (page) => menu(page).locator('[role="menuitem"]');
const act = (page, a) => menu(page).locator(`[data-act="${a}"]`);
const title = (page) => page.locator('#current-bookshelf-title');
const openMore = async (page) => { await more(page).click(); await expect(menu(page)).toBeVisible(); };

// 左の列 (スマホは引き出し) の木から開く
async function openShelf(page, id, name) {
    const narrow = page.viewportSize().width <= 900;
    if (narrow) await openDrawer(page);
    const node = page.locator(`#sidebar-bookshelf-tree .tree-node[data-bookshelf-id="${id}"]`);
    for (const up of ['all', 'novel']) {
        if (await node.isVisible()) break;
        const closed = page.locator(`#sidebar-bookshelf-tree .tree-node[data-bookshelf-id="${up}"] .tree-toggle[title="展開"]`);
        if (await closed.count()) await closed.click();
    }
    await node.locator('.bsr-label').click();
    await expect(title(page)).toHaveText(name);
    if (narrow) { await expect(page.locator('body')).not.toHaveClass(/drawer-open/); await expect(page.locator('#sidebar-bookshelf-tree')).not.toBeInViewport(); }
}
async function boot(page, size) {
    await page.setViewportSize(size);
    const mock = await bootWithPluginStore(page, { books: BOOKS, files });
    await expect(page.locator('#sidebar-bookshelf-tree .tree-node[data-smart="1"]')).toHaveCount(1); // お気に入り (標準のプラグイン)
    return mock;
}
const hits = (page) => page.evaluate(() => {
    const vis = (e) => e && e.getClientRects().length > 0;
    return [...document.querySelectorAll('.tree-node-menu, #filter-popover, #display-popover, #search-popover')].filter(vis).map((e) => e.id);
});

for (const [label, size] of [['スマホ390', PHONE], ['パソコン1280', DESK]]) {
    test.describe(label, () => {
        test('「…」の中は、自分の本棚・すべての本・自動の本棚の3通り', async ({ page }) => {
            await boot(page, size);
            const sp = await onPhone(page), IMPORT = sp ? [] : ['本を取り込む'];
            await openShelf(page, 'mid', '海外の小説');
            await openMore(page);
            await expect(items(page)).toHaveText(['この本棚の記事を作成', '本棚を編集', '子の本棚を追加', '上へ移動', '下へ移動', 'この本棚に本を手動で追加', ...IMPORT, '本棚を削除']);
            // 区切りの線の場所
            expect(await menu(page).evaluate((m) => [...m.children].map((c) => (c.tagName === 'HR' ? '/' : c.dataset.act)).join(' ')))
                .toBe(`write / shelf-edit add-child up down / manual-here${sp ? '' : ' import'} / shelf-delete`);
            await expect(menu(page).locator('[aria-disabled="true"]')).toHaveCount(0);
            await expect(more(page)).toHaveAttribute('aria-expanded', 'true');
            await more(page).click(); // もう一度押すと閉じる
            await expect(menu(page)).toHaveCount(0);
            await expect(more(page)).toHaveAttribute('aria-expanded', 'false');

            await openShelf(page, 'all', 'すべて');
            await expect(page.locator('#current-bookshelf-desc')).toHaveText('除外した本を除く');
            await openMore(page);
            await expect(items(page)).toHaveText(['本棚を編集', '本を手動で追加', ...IMPORT]);
            await page.keyboard.press('Escape');
            await expect(more(page)).toBeFocused();

            await openShelf(page, '~favorites', 'お気に入り');
            await openMore(page);
            await expect(items(page)).toHaveText(['本を手動で追加', ...IMPORT]);
        });

        test('端の本棚は動かせない向きが押せない。押せる向きは動く・編集はその本棚の欄を開く・削除は確かめる', async ({ page }) => {
            await boot(page, size);
            await openShelf(page, 'jp', '日本の小説');
            await openMore(page);
            await expect(act(page, 'up')).toHaveAttribute('aria-disabled', 'true');
            await expect(act(page, 'down')).not.toHaveAttribute('aria-disabled', /.*/);
            await act(page, 'up').click({ force: true });
            await expect(menu(page)).toBeVisible(); // 押しても何も起きない
            await act(page, 'down').click();
            await expect(page.locator('.toast', { hasText: '「日本の小説」を「海外の小説」の下へ移動しました' })).toBeVisible();
            await openMore(page);
            await expect(act(page, 'up')).not.toHaveAttribute('aria-disabled', /.*/);
            await act(page, 'shelf-delete').click();
            await expect(page.locator('.cfm-overlay')).toContainText('日本の小説');
            await page.locator('.cfm-cancel').click();
            await expect(title(page)).toHaveText('日本の小説');
            await openMore(page);
            await act(page, 'shelf-edit').click();
            await expect(page.locator('#shelves-page')).toBeVisible();
            await expect(page.locator('#shelves-page #bookshelf-name')).toHaveValue('日本の小説');
        });

        test('「…」と絞り込み・表示・検索の面は、Esc・外・戻る・画面の移動のどれでも残らない', async ({ page }) => {
            await boot(page, size);
            await openShelf(page, 'mid', '海外の小説');
            await openShelf(page, 'work', '仕事');
            const open = {
                'shelf-more-menu': () => more(page).click(),
                'filter-popover': () => page.locator('#toggle-filter').click(),
                'display-popover': () => page.locator('#toggle-display').click(),
                'search-popover': () => page.locator('#toggle-search').click(),
            };
            for (const [id, fn] of Object.entries(open)) {
                await fn();
                await expect.poll(() => hits(page), id).toEqual([id]);
                await page.keyboard.press('Escape');
                await expect.poll(() => hits(page), `${id} Esc`).toEqual([]);
                await expect(title(page)).toHaveText('仕事'); // 閉じるのは面だけ
                await fn();
                await expect.poll(() => hits(page), id).toEqual([id]);
                await title(page).click();
                await expect.poll(() => hits(page), `${id} 外`).toEqual([]);
                // 戻る → 前の本棚。進む → 元の本棚。どちらでも残らない
                await fn();
                await expect.poll(() => hits(page), id).toEqual([id]);
                await page.goBack();
                await expect(title(page)).toHaveText('海外の小説');
                expect(await hits(page), `${id} 戻る`).toEqual([]);
                await expect(page.locator(`[aria-expanded="true"]:is(#shelf-more, #toggle-filter, #toggle-display, #toggle-search)`)).toHaveCount(0);
                await fn();
                await expect.poll(() => hits(page), id).toEqual([id]);
                await page.goForward();
                await expect(title(page)).toHaveText('仕事');
                expect(await hits(page), `${id} 進む`).toEqual([]);
            }
            // ⌘K から別の本棚へ
            await openMore(page);
            await page.keyboard.press('Control+k');
            await expect(page.locator('#cmdk-input')).toBeVisible();
            expect(await hits(page)).toEqual([]);
        });

        test('「この本棚に本を手動で追加」は、選択の「本棚に追加」と同じく本棚と親の本棚に入る', async ({ page }) => {
            const { store } = await boot(page, size);
            const inShelf = (slug, a) => JSON.parse(store.get(`private/bookshelves/${slug}.json`)).books.includes(a);
            // 選択の「本棚に追加」: 「仕事」の本を「日本の小説」へ
            await openShelf(page, 'work', '仕事');
            await page.locator('#toggle-select-mode').click();
            await page.locator(`#bookshelf .book-item[data-asin="${asin(5)}"]`).click();
            await page.locator('#bulk-add-shelf').click();
            await page.locator('#bulk-shelf-list [data-bs-internal="sm1129b"]').click();
            await expect(page.locator('.toast', { hasText: '親の本棚（小説）に追加しました' })).toBeVisible();
            await page.locator('#toggle-select-mode').click();
            // 手動の追加
            await openShelf(page, 'jp', '日本の小説');
            await expect(page.locator('#bookshelf .book-item')).toHaveCount(3);
            await openMore(page);
            await act(page, 'manual-here').click();
            await expect(page.locator('#add-book-modal')).toBeVisible();
            await page.locator('#manual-asin').fill('B0NEW11290');
            await page.locator('#manual-title').fill('手で足した本');
            await page.locator('#add-manually').click();
            await expect(page.locator('.toast', { hasText: /「手で足した本」を「.*日本の小説」と親の本棚（小説）に追加しました。$/ })).toBeVisible();
            await page.locator('#add-book-modal-close').click();
            await expect(page.locator('#add-book-modal')).toBeHidden();
            await expect(more(page)).toBeFocused();
            await expect(page.locator('#bookshelf .book-item')).toHaveCount(4);
            await expect(page.locator('#bookshelf .book-item[data-asin="B0NEW11290"]')).toBeVisible();
            // 保存先: 2冊とも、本棚・親・すべての本に入り、ほかの本棚には入らない
            for (const a of [asin(5), 'B0NEW11290']) {
                await expect.poll(() => ['jp', 'novel', 'all', 'mid'].map((s) => inShelf(s, a)), { timeout: 15000 }).toEqual([true, true, true, false]);
            }
            for (const s of ['jp', 'novel', 'all']) expect(JSON.parse(store.get(`private/bookshelves/${s}.json`)).books.filter((a) => a === 'B0NEW11290')).toHaveLength(1);
        });

        test('自動の本棚から足した本は「すべての本」に入り、条件に合う本だけが入る事を知らせる。行き先は次に持ち越さない', async ({ page }) => {
            const { store } = await boot(page, size);
            await openShelf(page, '~favorites', 'お気に入り');
            await openMore(page);
            await act(page, 'manual').click();
            await page.locator('#manual-asin').fill('B0NEW11291');
            await page.locator('#manual-title').fill('自動の本棚から足した本');
            await page.locator('#add-manually').click();
            await expect(page.locator('.toast', { hasText: /「自動の本棚から足した本」を追加しました。「お気に入り」には条件に合う本だけが入ります。$/ })).toBeVisible();
            await page.locator('#add-book-modal-close').click();
            await expect(page.locator('#bookshelf .book-item')).toHaveCount(1); // ★5 の1冊のまま
            await expect.poll(() => JSON.parse(store.get('private/bookshelves/all.json')).books.includes('B0NEW11291'), { timeout: 15000 }).toBe(true);
            // 左の列の「＋」から開くと、行き先は出ない (今までどおり)
            if (size.width <= 900) await openDrawer(page);
            await page.locator('#sidebar-add-bookshelf').click();
            await page.locator('#sidebar-add-menu [data-act="manual"]').click();
            await page.locator('#manual-asin').fill('B0NEW11292');
            await page.locator('#manual-title').fill('＋から足した本');
            await page.locator('#add-manually').click();
            await expect(page.locator('.toast', { hasText: /「＋から足した本」を追加しました。$/ })).toBeVisible();
        });
    });
}

test('画面が替わる時に閉じるのは浮く物だけ＝打ちかけの小窓と確認の箱は残る', async ({ page }) => {
    await boot(page, DESK);
    await openShelf(page, 'mid', '海外の小説');
    await openMore(page);
    await act(page, 'manual-here').click();
    await page.locator('#manual-title').fill('打ちかけ');
    await page.goBack(); // 打った物が在る＝確かめる箱が出る
    await expect(page.locator('.cfm-overlay')).toContainText('入力した内容を破棄しますか？');
    await page.goBack(); // 箱が出ている間の「戻る」は、箱だけを閉じる
    await expect(page.locator('.cfm-overlay')).toHaveCount(0);
    await expect(page.locator('#manual-title')).toHaveValue('打ちかけ');
    await expect(title(page)).toHaveText('海外の小説');
});

// ホームのメニューも同じ口で閉じる (設計書24 K-5 の 消7)
for (const [label, size] of [['スマホ390', PHONE], ['パソコン1280', DESK]]) {
    test(`${label}: ホームの「…」を開いて戻る・進むと、メニューが残らない`, async ({ page }) => {
        await boot(page, size);
        await openShelf(page, 'mid', '海外の小説');
        await page.locator(size === PHONE ? '#mobile-bottom-nav [data-mobile-nav="home"]' : '.sidebar-brand').click();
        const home = page.locator('#dashboard-home-menu');
        for (const go of ['goBack', 'goForward']) {
            if (go === 'goForward') await page.goForward();
            await page.locator('#dashboard-home-menu-btn').click();
            await expect(home).toBeVisible();
            await page.goBack();
            await expect(title(page)).toBeVisible();
            await expect(home).toHaveCount(0);
        }
    });
}

test('スマホ: 引き出しの本棚の「…」を開いて戻ると、メニューも引き出しも残らない', async ({ page }) => {
    await boot(page, PHONE);
    await openDrawer(page);
    await page.locator('#sidebar-bookshelf-tree .tree-node[data-bookshelf-id="all"] .tree-more').click();
    await expect.poll(() => hits(page)).toEqual(['tree-node-menu']);
    await page.goBack();
    await expect(page.locator('body')).not.toHaveClass(/drawer-open/);
    expect(await hits(page)).toEqual([]);
});

for (const [w, h] of [[320, 568], [360, 740], [390, 844], [920, 800], [1280, 800]]) {
    test(`幅${w}: 頭のボタンは36・押せる範囲は44×40.8で隣と重ならず、名前と「…」の中が切れない`, async ({ page }) => {
        await boot(page, { width: w, height: h });
        const measure = () => page.evaluate(() => {
            const r = (e) => { const b = e.getBoundingClientRect(); return { l: b.left, r: b.right, t: b.top, b: b.bottom, w: b.width, h: b.height }; };
            const btns = ['toggle-search', 'toggle-filter', 'toggle-display', 'toggle-select-mode', 'shelf-more'].map((id) => {
                const e = document.getElementById(id), b = r(e), p = getComputedStyle(e, '::before'), px = (v) => parseFloat(v);
                return { id, ...b, radius: getComputedStyle(e).borderRadius, hitL: b.l + 1 + px(p.left), hitR: b.r - 1 - px(p.right), hitT: b.t + 1 + px(p.top), hitB: b.b - 1 - px(p.bottom) };
            });
            const t = document.getElementById('current-bookshelf-title'), head = r(document.querySelector('.bookshelf-view-header'));
            return { btns, head, title: { ...r(t), cutX: t.scrollWidth - t.clientWidth, cutY: t.scrollHeight - t.clientHeight, lines: Math.round(t.clientHeight / (parseFloat(getComputedStyle(t).fontSize) * 1.15)) }, over: document.documentElement.scrollWidth - innerWidth };
        });
        await openShelf(page, 'jp', '日本の小説');
        const m = await measure();
        expect(m.over).toBeLessThanOrEqual(0);
        for (const b of m.btns) {
            expect(b.h, b.id).toBeCloseTo(36, 1);
            if (b.id !== 'toggle-select-mode' || w <= 900) expect(b.w, b.id).toBeCloseTo(36, 1);
            expect(b.radius).toBe('8px');
            expect(b.hitB - b.hitT, `${b.id} 縦`).toBeCloseTo(44, 1);
            expect(b.hitR - b.hitL, `${b.id} 横`).toBeCloseTo(b.w + 4.8, 1);
            expect(b.r).toBeLessThanOrEqual(m.head.r);
        }
        for (let i = 1; i < m.btns.length; i++) expect(m.btns[i].hitL - m.btns[i - 1].hitR, m.btns[i].id).toBeGreaterThanOrEqual(-0.05);
        // 「日本の小説」は1行で全部見える
        expect(m.title.cutX).toBeLessThanOrEqual(0);
        expect(m.title.cutY).toBeLessThanOrEqual(1);
        expect(m.title.r).toBeLessThanOrEqual(m.btns[0].hitL);
        // 押せる範囲の端 (見た目の外) を押しても、そのボタンが受ける
        for (const b of m.btns) await expect.poll(() => page.evaluate(([x, y]) => document.elementFromPoint(x, y)?.closest('button')?.id, [b.l + b.w / 2, b.hitB - 1]), b.id).toBe(b.id); // 引き出しの幕が消え切るのを待つ
        // 「…」の中: 画面に収まり、字が切れない
        await openMore(page);
        const box = await menu(page).evaluate((e) => { const b = e.getBoundingClientRect(); return { l: b.left, r: b.right, b: b.bottom, t: b.top, cut: [...e.querySelectorAll('button')].filter((x) => x.scrollWidth > x.clientWidth || x.getBoundingClientRect().height < 40).length, sy: e.scrollHeight - e.clientHeight }; });
        expect(box.l).toBeGreaterThanOrEqual(8);
        expect(box.b).toBeLessThanOrEqual(h - 8);
        expect(box.cut).toBe(0);
        expect(box.sy).toBeLessThanOrEqual(0);
        const last = m.btns[4];
        expect(box.r).toBeCloseTo(last.r, 0);
        expect(box.t - last.b).toBeCloseTo(4, 0);
        await page.keyboard.press('Escape');
        // ボタンの位置が動いても、検索・表示・絞り込みの面は一覧の箱の中に収まる
        for (const [btn, pop] of [['toggle-search', 'search-popover'], ['toggle-filter', 'filter-popover'], ['toggle-display', 'display-popover']]) {
            await page.locator(`#${btn}`).click();
            await expect(page.locator(`#${pop}`)).toBeVisible();
            const out = await page.evaluate((id) => { const p = document.getElementById(id).getBoundingClientRect(), v = document.getElementById('view-bookshelf').getBoundingClientRect(); return [Math.max(0, Math.max(v.left, 0) - p.left), Math.max(0, p.right - Math.min(v.right, innerWidth))]; }, pop);
            if (pop !== 'filter-popover' || w <= 900) expect(out, pop).toEqual([0, 0]);
            await page.locator(`#${btn}`).click();
        }
        // 5つの位置は、どの本棚でも同じ
        const at = (x) => x.btns.map((b) => Math.round(b.l));
        await openShelf(page, 'all', 'すべて');
        expect(at(await measure())).toEqual(at(m));
        await openShelf(page, '~favorites', 'お気に入り');
        expect(at(await measure())).toEqual(at(m));
        // 全角40字: 2行までで止まり、ボタンに重ならない。全文は title と読み上げの名前
        await openShelf(page, 'long', LONG);
        const lg = await measure();
        expect(lg.title.lines).toBeLessThanOrEqual(2);
        expect(lg.title.r).toBeLessThanOrEqual(lg.btns[0].hitL);
        expect(at(lg)).toEqual(at(m));
        expect(await title(page).evaluate((e) => getComputedStyle(e).webkitLineClamp)).toBe('2');
        if (w === 1280) expect(lg.title.cutY).toBeLessThanOrEqual(1);
        await expect(title(page)).toHaveAttribute('title', LONG);
        await expect(page.getByRole('heading', { name: LONG, exact: true })).toBeVisible();
        if (process.env.SHOTS_1129) {
            await openMore(page);
            await page.screenshot({ path: `${process.env.SHOTS_1129}/${test.info().project.name}-${w}-long.png` });
        }
        console.log(`M1129 ${test.info().project.name} ${w}`, JSON.stringify({ btns: m.btns.map((b) => [b.id, +b.l.toFixed(1), +b.r.toFixed(1), +b.hitL.toFixed(1), +b.hitR.toFixed(1), +b.hitT.toFixed(1), +b.hitB.toFixed(1)]), name: +m.title.w.toFixed(1), long: lg.title, menu: box }));
    });
}
