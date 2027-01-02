// イシュー#1129: 左の列の本棚の木 (設計書24 K-5 の 既38・N4・候22・外73・外75・既37a)。
// 初めの開き具合・今の保存値・キーだけの操作・押せる範囲の重なり・下のボタンの字・キーの書き方。chromium と webkit で流す。
// SHOT_DIR を渡すと画面を撮る。
import { test, expect } from './helpers/test-base.js';
import { bootWithPluginStore } from './helpers/plugin-store.js';
import { openDrawer } from './helpers/nav.js';
import { focusIn, tabTo, expectFocusIn, treeKeysTo } from './helpers/keys.js';

const KEY = 'bookshelf_treeExpanded_v1';
const BOOKS = Array.from({ length: 6 }, (_, i) => ({
    asin: `B0LT00000${i}`, title: `見本の本 ${i}`, authors: '著者', acquiredTime: 1735657200000 + i * 1000,
    readStatus: 'UNKNOWN', productImage: '', source: 'fixture', addedDate: 1700000000000,
}));
// 「すべての本」の直下に n 個。初めの1つだけ子を持つ
const shelves = (n) => [
    { internalId: 'psall001', slug: 'all', name: 'すべて', isSpecial: true },
    ...Array.from({ length: n }, (_, i) => ({ internalId: `lt${i}`, slug: `top${i}`, name: `直下の本棚${i}`, parent: 'psall001' })),
    { internalId: 'ltc0', slug: 'child0', name: '子の本棚0', parent: 'lt0' },
    { internalId: 'ltc1', slug: 'child1', name: '子の本棚1', parent: 'lt0' },
];
const LONG = 'とても長い名前の本棚を作った時に左の列の木でどう見えるかを確かめるための見本の名前';
const PHONE = { width: 390, height: 844 };
const DESK = { width: 1280, height: 800 };
// スマホ (端末の名乗りで決まる。幅ではない) の［本を取り込む］は、設定の「蔵書」だけに在る (イシュー#1180・ADR-280)
const onPhone = (page) => page.evaluate(() => /iPhone|iPad|iPod|Android/.test(navigator.userAgent));
const tree = (page) => page.locator('#sidebar-bookshelf-tree');
const node = (page, id) => tree(page).locator(`.tree-node[data-bookshelf-id="${id}"]`);
const saved = (page) => page.evaluate((k) => localStorage.getItem(k), KEY);
const shot = (page, name) => (process.env.SHOT_DIR ? page.screenshot({ path: `${process.env.SHOT_DIR}/${name}.png` }) : null);

async function boot(page, { n = 7, size = DESK, keep, longName } = {}) {
    await page.setViewportSize(size);
    if (keep !== undefined) await page.addInitScript(([k, v]) => { if (!sessionStorage.getItem('lt-seeded')) { sessionStorage.setItem('lt-seeded', '1'); localStorage.setItem(k, v); } }, [KEY, keep]);
    const list = shelves(n);
    if (longName) list.find((s) => s.slug === 'top1').name = longName;
    const files = { 'private/bookshelves.json': JSON.stringify({ bookshelves: list }) };
    list.slice(1).forEach((s) => { files[`private/bookshelves/${s.slug}.json`] = JSON.stringify({ books: [BOOKS[0].asin] }); });
    await bootWithPluginStore(page, { books: BOOKS, files });
    await expect(tree(page).locator('.tree-node[data-smart="1"]')).toHaveCount(1); // お気に入り (標準のプラグイン)
    await expect(node(page, 'all')).toHaveAttribute('aria-expanded', /true|false/); // 本棚が読めた
}

test.describe('初めの開き具合', () => {
    test('直下が7つ: 開いて見せる。見せるだけで保存はしない', async ({ page }) => {
        await boot(page, { n: 7 });
        await expect(node(page, 'all')).toHaveAttribute('aria-expanded', 'true');
        await expect(node(page, 'top6')).toBeVisible();
        await expect(node(page, 'child0')).toHaveCount(0); // 開くのは直下まで
        expect(await saved(page)).toBeNull();
        await shot(page, 'tree7-1280');
    });
    test('直下が8つ: 閉じたまま', async ({ page }) => {
        await boot(page, { n: 8 });
        await expect(node(page, 'all')).toHaveAttribute('aria-expanded', 'false');
        await expect(node(page, 'top0')).toHaveCount(0);
        expect(await saved(page)).toBeNull();
    });
    test('開け閉めした後: その状態を保存し、読み直しても同じ', async ({ page }) => {
        await boot(page, { n: 7 });
        await node(page, 'top0').locator('.tree-toggle').click(); // 見えていた「すべての本」の開きも一緒に残る
        await expect(node(page, 'child0')).toBeVisible();
        expect(JSON.parse(await saved(page)).sort()).toEqual(['lt0', 'psall001']);
        await node(page, 'all').locator('.tree-toggle').click();
        await expect(node(page, 'top0')).toHaveCount(0);
        await page.reload();
        await expect(node(page, 'all')).toHaveAttribute('aria-expanded', 'false'); // 7つでも、利用者が閉じたら閉じたまま
        await expect(node(page, 'top0')).toHaveCount(0);
    });
    test('並べ替えた時も、見えていた開き具合を保存する', async ({ page }) => {
        await boot(page, { n: 7 });
        const from = await node(page, 'top2').boundingBox(), to = await node(page, 'top1').boundingBox();
        await page.mouse.move(from.x + 60, from.y + from.height / 2);
        await page.mouse.down();
        await page.mouse.move(from.x + 70, from.y + from.height / 2, { steps: 4 });
        await expect(tree(page).locator('.tree-dragging')).toHaveCount(1);
        await page.mouse.move(to.x + 70, to.y + 4, { steps: 5 });
        await expect(node(page, 'top1')).toHaveClass(/tree-drop-before/);
        await page.mouse.up();
        await expect.poll(() => tree(page).locator('.tree-node').evaluateAll((els) => els.slice(1, 4).map((e) => e.dataset.bookshelfId).join())).toBe('top0,top2,top1');
        await expect.poll(() => saved(page)).toBe('["psall001"]');
        await expect(node(page, 'top2')).toBeVisible();
    });
    for (const [keep, all, child] of [['[]', 'false', false], ['["psall001"]', 'true', false], ['["psall001","lt0"]', 'true', true], ['["lt0"]', 'false', false]]) {
        test(`今の保存値 ${keep} の人は、開き具合が変わらない`, async ({ page }) => {
            await boot(page, { n: 7, keep });
            await expect(node(page, 'all')).toHaveAttribute('aria-expanded', all);
            await expect(node(page, 'child0')).toHaveCount(child ? 1 : 0);
            expect(await saved(page)).toBe(keep);
        });
    }
});

test('キーだけ: Tab で1回止まり、↑↓ で移り、→ ← で開け閉め、「…」は次の Tab、Enter で本棚が開く', async ({ page }) => {
    await boot(page, { n: 7 });
    const T = '#sidebar-bookshelf-tree';
    const rowSel = (id) => `${T} .tree-node[data-bookshelf-id="${id}"]`;
    await expect(tree(page)).toHaveAttribute('role', 'tree');
    await expect(tree(page).locator('.tree-node[tabindex="0"]')).toHaveCount(1);
    await expect(tree(page).locator('button[tabindex="0"]')).toHaveCount(1);
    await tabTo(page, `${T} .tree-node`, { max: 40 });
    await page.keyboard.press('Home');
    await expectFocusIn(page, rowSel('all'));
    await page.keyboard.press('ArrowDown');
    await expectFocusIn(page, rowSel('top0'));
    await page.keyboard.press('ArrowRight'); // 開く。フォーカスは同じ行
    await expect(node(page, 'child0')).toBeVisible();
    await expectFocusIn(page, rowSel('top0'), '開いた後の同じ行');
    await page.keyboard.press('ArrowRight'); // 最初の子へ
    await expectFocusIn(page, rowSel('child0'));
    await page.keyboard.press('ArrowRight'); // 子の無い行では動かない
    await expectFocusIn(page, rowSel('child0'));
    await page.keyboard.press('ArrowLeft'); // 親へ
    await expectFocusIn(page, rowSel('top0'));
    await page.keyboard.press('ArrowLeft'); // 閉じる
    await expect(node(page, 'child0')).toHaveCount(0);
    await expectFocusIn(page, rowSel('top0'), '閉じた後の同じ行');
    await page.keyboard.press('End'); // 自動の本棚 (お気に入り) は直下の本棚の後ろに並ぶ。「…」が無い
    await expect(tree(page).locator('.tree-node[data-smart="1"]')).toBeFocused();
    await expect(tree(page).locator('button[tabindex="0"]')).toHaveCount(0);
    await page.keyboard.press('ArrowUp');
    await expectFocusIn(page, rowSel('top6'));
    // 「…」は次の Tab。その次の Tab は木の外
    await page.keyboard.press('Tab');
    expect(await focusIn(page, `${rowSel('top6')} .tree-more`, { exact: true })).toBe(true);
    await page.keyboard.press('Enter');
    await expect(page.locator('#tree-node-menu')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.locator('#tree-node-menu')).toHaveCount(0);
    await expectFocusIn(page, `${rowSel('top6')} .tree-more`, '閉じた後の「…」');
    await page.keyboard.press('Tab');
    expect(await focusIn(page, T)).toBe(false);
    await page.keyboard.press('Shift+Tab');
    await page.keyboard.press('Shift+Tab');
    await expectFocusIn(page, rowSel('top6'), '戻った時も同じ行');
    await treeKeysTo(page, 'child1');
    await shot(page, 'tree-focus-1280');
    await page.keyboard.press('Enter');
    await expect(page.locator('#current-bookshelf-title')).toHaveText('子の本棚1');
    await expectFocusIn(page, '#bookshelf', '本の一覧');
    // 木の外に居る間は、開いている本棚の行で Tab が止まる
    await expect(tree(page).locator('.tree-node[tabindex="0"]')).toHaveAttribute('data-bookshelf-id', 'child1');
    await expect(node(page, 'child1')).toHaveAttribute('aria-selected', 'true');
});

// 押せる範囲 (::after まで) を座標で測り、隣と重ならない事を見る。端の内側を突いて、その物が受ける事も見る
const hitRects = (page) => page.evaluate(() => {
    const out = [];
    const add = (name, el) => {
        const r = el.getBoundingClientRect(), a = getComputedStyle(el, '::after');
        const w = parseFloat(a.width), h = parseFloat(a.height), cx = r.left + r.width / 2, cy = r.top + r.height / 2;
        out.push({ name, el, l: cx - w / 2, r: cx + w / 2, t: cy - h / 2, b: cy + h / 2 });
    };
    add('管理', document.getElementById('sidebar-manage-bookshelves'));
    add('＋', document.getElementById('sidebar-add-bookshelf'));
    const box = document.getElementById('sidebar-bookshelf-tree').getBoundingClientRect();
    const rows = [...document.querySelectorAll('#sidebar-bookshelf-tree .tree-node')];
    const seen = rows.filter((n) => { const r = n.getBoundingClientRect(); return r.top >= box.top - 0.5 && r.bottom <= box.bottom + 0.5; });
    seen.forEach((n) => {
        const id = n.dataset.bookshelfId;
        for (const c of ['more', 'toggle']) { const b = n.querySelector(`.tree-${c}`); if (b) add(`${id} ${c}`, b); }
    });
    const rowRects = seen.map((n) => { const r = n.getBoundingClientRect(); return { name: n.dataset.bookshelfId, t: r.top, b: r.bottom, l: r.left, r: r.right }; });
    const cross = (a, b) => Math.min(Math.min(a.r, b.r) - Math.max(a.l, b.l), Math.min(a.b, b.b) - Math.max(a.t, b.t));
    const over = [];
    out.forEach((a, i) => {
        out.slice(i + 1).forEach((b) => { const x = cross(a, b); if (x > 0.05) over.push(`${a.name}×${b.name} ${x.toFixed(2)}`); });
        rowRects.forEach((b) => { if (a.name.startsWith(`${b.name} `)) return; const x = cross(a, b); if (x > 0.05) over.push(`${a.name}×行${b.name} ${x.toFixed(2)}`); });
    });
    const missed = [];
    for (const a of out) for (const [x, y] of [[a.l + 2, (a.t + a.b) / 2], [a.r - 2, (a.t + a.b) / 2], [(a.l + a.r) / 2, a.t + 2], [(a.l + a.r) / 2, a.b - 2]]) {
        const e = document.elementFromPoint(x, y);
        if (!e || !a.el.contains(e)) missed.push(`${a.name} (${x.toFixed(1)},${y.toFixed(1)}) → ${e ? e.id || e.className : 'なし'}`);
    }
    return { over, missed, rows: rowRects.map((r) => r.b - r.t), total: rows.length, size: out.map(({ name, l, r, t, b }) => ({ name, w: r - l, h: b - t })) };
});
for (const [w, h] of [[320, 568], [390, 844], [1280, 800]]) {
    test(`押せる範囲が決めの値で、隣と行に重ならない (${w}×${h})`, async ({ page }) => {
        await boot(page, { n: 7, size: { width: w, height: h }, keep: '["psall001","lt0"]' });
        if (w <= 900) { await openDrawer(page); await expect.poll(() => page.locator('#app-sidebar').evaluate((e) => Math.round(e.getBoundingClientRect().left))).toBe(0); }
        const m = await hitRects(page);
        const want = w <= 900 ? 40 : 24;
        expect(m.rows.length).toBeGreaterThanOrEqual(2);
        expect(m.over).toEqual([]);
        expect(m.missed).toEqual([]);
        for (const s of m.size) {
            if (s.name === '管理' || s.name === '＋') { expect(s.h, s.name).toBeCloseTo(40, 1); expect(s.w, s.name).toBeGreaterThanOrEqual(24); }
            else { expect(s.w, s.name).toBeCloseTo(want, 1); expect(s.h, s.name).toBeGreaterThanOrEqual(24); }
        }
        if (w <= 900) for (const r of m.rows) expect(r).toBeCloseTo(44, 1);
        const foot = await page.locator('#header-controls').evaluate((e) => ({ tops: [...new Set([...e.children].map((c) => Math.round(c.getBoundingClientRect().top)))].length, w: e.scrollWidth - e.clientWidth }));
        console.log(`[${w}] 見える行 ${m.rows.length}/${m.total}・行の高さ ${m.rows[0].toFixed(1)}・下のボタン ${foot.tops}段`);
        if (w <= 900) expect(foot.tops).toBe(1);
        expect(foot.w).toBeLessThanOrEqual(0); // 下のボタンが箱からはみ出さない
        await shot(page, `hit-${w}`);
    });
}

test('長い名前: 木では1行で「…」に省き、全文は title に在る', async ({ page }) => {
    await boot(page, { n: 7, longName: LONG });
    const label = node(page, 'top1').locator('.bsr-label');
    await expect(label).toHaveAttribute('title', LONG);
    const m = await label.evaluate((e) => ({ cut: e.scrollWidth > e.clientWidth + 1, dots: getComputedStyle(e).textOverflow, wrap: getComputedStyle(e).whiteSpace }));
    expect(m).toEqual({ cut: true, dots: 'ellipsis', wrap: 'nowrap' }); // 監査の除外 (tests/audit/layout-allowlist.json) は、省略表示が付いている時だけ効く
});

test('下のボタン: 絵の右に字が付き、入っている間は押した形になる', async ({ page }) => {
    await boot(page, { n: 7 });
    const btn = (name) => page.locator('#header-controls').getByRole('button', { name });
    for (const name of ['ダークテーマ', 'シリーズまとめ']) {
        await expect(btn(name)).toHaveText(name);
        await expect(btn(name).locator('svg')).toBeVisible();
        await expect(btn(name)).toHaveAttribute('aria-pressed', 'false');
    }
    await btn('ダークテーマ').click();
    await expect(btn('ダークテーマ')).toHaveAttribute('aria-pressed', 'true');
    await expect(btn('ダークテーマ')).toHaveClass(/is-on/);
    await shot(page, 'foot-dark-1280');
    // 暗い配色で、アカウントの箱が白いまま残らない (定義の無い色の名前を使っていた)
    await expect.poll(() => page.evaluate(() => {
        const probe = document.createElement('i'); probe.style.background = 'var(--panel)'; document.body.append(probe);
        const v = getComputedStyle(probe).backgroundColor; probe.remove();
        return v === getComputedStyle(document.getElementById('sidebar-account')).backgroundColor;
    })).toBe(true);
});

test('キーの字は機械に合わせて1つの書き方で出し、幅900以下では出さない', async ({ page }) => {
    await boot(page, { n: 7 });
    const mac = await page.evaluate(() => window.Shortcuts.isMac());
    const key = (k) => (mac ? `⌘${k}` : `Ctrl+${k}`);
    await expect(page.locator('#sidebar-search .nav-kbd')).toHaveText(key('K'));
    await expect(page.locator('#sidebar-search')).toHaveAttribute('title', `検索（${key('K')}）`);
    await expect(page.locator('#sidebar-toggle-btn')).toHaveAttribute('title', `左の列を開閉（${key('[')}）`);
    await expect(page.locator('#detail-toggle-btn')).toHaveAttribute('title', `右の列を開閉（${key(']')}）`);
    await page.setViewportSize(PHONE);
    await expect(page.locator('#sidebar-search .nav-kbd')).toBeHidden();
    await expect(page.locator('#sidebar-search')).toHaveAttribute('title', '検索');
    await page.setViewportSize(DESK);
    await expect(page.locator('#sidebar-search .nav-kbd')).toHaveText(key('K'));
});

test('⌘K の5行の字 (スマホは［本を取り込む］を除く4行) と、キーの一覧の行', async ({ page }) => {
    await boot(page, { n: 7 });
    const mod = await page.evaluate(() => (window.Shortcuts.isMac() ? 'Meta' : 'Control'));
    await page.keyboard.press(`${mod}+k`);
    const sp = await onPhone(page);
    for (const t of ['本棚を追加', '本を取り込む', '本を手動で追加', '左の列を開閉', '右の列を開閉']) {
        await page.locator('#cmdk-input').fill(t);
        const row = page.locator('#command-palette').getByText(t, { exact: true });
        if (sp && t === '本を取り込む') await expect(row).toHaveCount(0);
        else await expect(row.first()).toBeVisible();
    }
    await page.locator('#cmdk-input').fill('本を手動で追加');
    await page.keyboard.press('Enter');
    await expect(page.locator('#add-book-modal')).toHaveClass(/show/);
    // 押している間の一覧 (文字の欄の中でも出る ⌘/・Ctrl+/)
    await page.keyboard.down(mod);
    await page.keyboard.down('/');
    const help = page.locator('#shortcut-peek-body');
    await expect(help.locator('[data-shortcut-id="addBook.asin"]')).toContainText('本の情報を取得する');
    await expect(help.locator('[data-shortcut-id^="tree."]')).toHaveCount(4);
    await page.keyboard.up('/');
    await page.keyboard.up(mod);
});
