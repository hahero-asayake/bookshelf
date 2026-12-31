// イシュー#1132: 並び順の初めの向き・並び順ごとの向きの覚え・説明の字・「表示」の面の並べ方 (設計書24 K-5 の外74・外76・目54・この回3)。
// 今の並び順と向きの正は端末の設定の sortOrder・sortDirection で、更新した直後も、古い版で開いた後も動かさない。
// sortDirections は「その並び順を次に選んだ時の向き」だけに使う。操作は画面の「表示」の面から通す。
import { test, expect } from './helpers/test-base.js';
import { waitForAppLoaded } from './helpers/app-misc.js';
import { bootWithPluginStore, loadedPluginIds } from './helpers/plugin-store.js';
import { openDrawer } from './helpers/nav.js';
import { bootAppForTest } from './helpers/gate-setup.js';
import { createHubStateForTest, seedHubDataForTest, seedHubLoginForTest, mockHubForTest, waitForHubStartupForTest, waitForHubFileContainsForTest } from './helpers/gate-hub.js';

const DEVICE_KEY = 'virtualBookshelf_deviceSettings';
// [asin, 題, 著者, 購入日の順 (大きいほど新しい)]。題・著者・購入日・手動の順が、どれも違う並びになる見本
const FOUR = [['B0SD000001', 'さくら', '著者 3', 2], ['B0SD000002', 'あさひ', '著者 4', 4], ['B0SD000003', 'たけ', '著者 1', 1], ['B0SD000004', 'かもめ', '著者 2', 3]];
const SHELF = [1, 3, 2, 4]; // 手動の順 (asin の末尾の数字)
const BY = { titleAsc: [2, 4, 1, 3], titleDesc: [3, 1, 4, 2], authorsAsc: [3, 4, 1, 2], dateNew: [2, 4, 1, 3], dateOld: [3, 1, 4, 2] };

// device: 端末の設定 (null＝まだ無い)。settings: 端末の控えの設定。読み直しでは入れ直さない
async function boot(page, { rows = FOUR, order = SHELF.map((n) => `B0SD00000${n}`), device = null, settings = {} } = {}) {
    const books = rows.map(([asin, title, authors, at]) => ({ asin, title, authors, acquiredTime: 1727000000000 + at * 1000, readStatus: 'READ', productImage: '', source: 'fixture', addedDate: 1727000000000 }));
    const userData = { bookshelves: [{ id: 'all', internalId: 'fixall1132', name: 'すべての本', isSpecial: true, books: order }], notes: {}, settings, bookOrder: { all: order }, stats: {}, version: '2.0' };
    await page.addInitScript(([u, l, d, key]) => {
        if (localStorage.getItem('__seeded') === '1') return;
        localStorage.setItem('__seeded', '1');
        localStorage.setItem('virtualBookshelf_userData', u);
        localStorage.setItem('virtualBookshelf_library', l);
        localStorage.setItem('bookshelf_sync', JSON.stringify({ method: 'local' }));
        if (d) localStorage.setItem(key, d);
    }, [JSON.stringify(userData), JSON.stringify({ books, metadata: { totalBooks: books.length } }), device && JSON.stringify(device), DEVICE_KEY]);
    await page.goto('index.html#/bookshelf/all');
    await waitForAppLoaded(page, { books: rows.length });
    await expect(page.locator('#toggle-display')).toBeVisible();
}
const reload = async (page) => { await page.reload(); await waitForAppLoaded(page, { minBooks: 1 }); await expect(page.locator('#toggle-display')).toBeVisible(); };
const shown = (page) => page.locator('#bookshelf > .book-item').evaluateAll((els) => els.map((e) => Number(e.dataset.asin.slice(-2))));
const expectShown = (page, want) => expect.poll(() => shown(page)).toEqual(want);
const deviceOf = (page) => page.evaluate((k) => JSON.parse(localStorage.getItem(k) || 'null'), DEVICE_KEY);
const pop = (page) => page.locator('#display-popover');
const dir = (page) => page.locator('#sort-direction');
async function openDisplay(page) {
    if (!(await pop(page).isVisible())) await page.locator('#toggle-display').click();
    await expect(pop(page)).toBeVisible();
}
const pick = (page, v) => page.locator('#sort-order').selectOption(v);

test.describe('並び順の向き (#1132 外74)', () => {
    test('タイトルと著者は昇順、購入日は新しい順から始まる', async ({ page }) => {
        await boot(page);
        await expectShown(page, SHELF);
        await openDisplay(page);
        await expect(dir(page)).toBeHidden();
        await pick(page, 'title');
        await expectShown(page, BY.titleAsc);
        await expect(dir(page)).toHaveText('昇順（A→Z）');
        await pick(page, 'acquiredTime');
        await expectShown(page, BY.dateNew);
        await expect(dir(page)).toHaveText('新しい順');
        await pick(page, 'authors');
        await expectShown(page, BY.authorsAsc);
        await expect(dir(page)).toHaveText('昇順（A→Z）');
        await pick(page, 'custom');
        await expectShown(page, SHELF);
        // 選んだだけでは、向きを覚えない
        expect((await deviceOf(page)).sortDirections).toBeUndefined();
    });

    test('変えた向きは並び順ごとに覚え、読み直しても残る', async ({ page }) => {
        await boot(page);
        await openDisplay(page);
        await pick(page, 'title');
        await dir(page).click();
        await expectShown(page, BY.titleDesc);
        await pick(page, 'acquiredTime');
        await expect(dir(page)).toHaveText('新しい順');
        await dir(page).click();
        await expectShown(page, BY.dateOld);
        await pick(page, 'authors');
        await expect(dir(page)).toHaveText('昇順（A→Z）');
        await pick(page, 'title');
        await expect(dir(page)).toHaveText('降順（Z→A）');
        await expectShown(page, BY.titleDesc);
        expect((await deviceOf(page)).sortDirections).toEqual({ title: 'desc', acquiredTime: 'asc' });

        await reload(page);
        await expectShown(page, BY.titleDesc);
        await openDisplay(page);
        await pick(page, 'acquiredTime');
        await expectShown(page, BY.dateOld);
        await pick(page, 'authors');
        await expectShown(page, BY.authorsAsc);
        // 元の向きへ戻した事も覚える
        await pick(page, 'title');
        await dir(page).click();
        await pick(page, 'custom');
        await pick(page, 'title');
        await expectShown(page, BY.titleAsc);
    });

    // [名前, 端末の設定, 起動した時の並び, その時の向き, ほかの順を選んで戻った時の並び, その時の向き]
    const KEPT = [
        ['タイトルの昇順', { sortOrder: 'title', sortDirection: 'asc' }, BY.titleAsc, 'asc', BY.titleAsc],
        ['タイトルの降順 (旧い初めの値かもしれない)', { sortOrder: 'title', sortDirection: 'desc' }, BY.titleDesc, 'desc', BY.titleAsc],
        ['向きの値が無い', { sortOrder: 'title' }, BY.titleDesc, 'desc', BY.titleAsc],
        ['購入日の古い順', { sortOrder: 'acquiredTime', sortDirection: 'asc' }, BY.dateOld, 'asc', BY.dateOld],
        ['購入日の新しい順', { sortOrder: 'acquiredTime', sortDirection: 'desc' }, BY.dateNew, 'desc', BY.dateNew],
        ['古い版で向きを変えた後 (覚えが今の向きと食い違う)', { sortOrder: 'title', sortDirection: 'desc', sortDirections: { title: 'asc', acquiredTime: 'asc' } }, BY.titleDesc, 'desc', BY.titleDesc],
        ['古い版が書いた後 (覚えが落ちた)', { sortOrder: 'acquiredTime', sortDirection: 'asc', coverSize: 'medium' }, BY.dateOld, 'asc', BY.dateOld],
        ['覚えが知らない形', { sortOrder: 'title', sortDirection: 'desc', sortDirections: ['asc'] }, BY.titleDesc, 'desc', BY.titleAsc],
        ['覚えが null', { sortOrder: 'title', sortDirection: 'desc', sortDirections: null }, BY.titleDesc, 'desc', BY.titleAsc],
        ['覚えの中が知らない値', { sortOrder: 'title', sortDirection: 'desc', sortDirections: { title: 'up', custom: 'asc' } }, BY.titleDesc, 'desc', BY.titleAsc],
    ];
    for (const [name, device, now, nowDir, back] of KEPT) {
        test(`今の保存値: ${name} は、更新の直後に並びも向きも変わらない`, async ({ page }) => {
            await boot(page, { device });
            await expectShown(page, now);
            await openDisplay(page);
            await expect(page.locator('#sort-order')).toHaveValue(device.sortOrder);
            expect(await page.evaluate(() => window.bookshelf.sortDirection)).toBe(nowDir);
            // もう一度読み直しても同じ
            await reload(page);
            await expectShown(page, now);
            // ほかの順を選んで戻った時から、初めの向きか覚えが効く
            await openDisplay(page);
            await pick(page, 'authors');
            await expectShown(page, BY.authorsAsc);
            await pick(page, device.sortOrder);
            await expectShown(page, back);
        });
    }

    test('端末の設定の外に残った覚え (別の端末の値かもしれない) は拾わない', async ({ page }) => {
        await boot(page, { device: { sortOrder: 'custom', sortDirection: 'desc' }, settings: { sortDirections: { title: 'desc', acquiredTime: 'asc' } } });
        await openDisplay(page);
        await pick(page, 'title');
        await expectShown(page, BY.titleAsc);
        await pick(page, 'acquiredTime');
        await expectShown(page, BY.dateNew);
    });

    test('保存先の設定に紛れた別の端末の覚えは、読み込んでも使わず、書き戻さない', async ({ page }) => {
        const { store } = await bootWithPluginStore(page, { files: { 'private/settings.json': JSON.stringify({ sortOrder: 'authors', sortDirection: 'desc', sortDirections: { title: 'desc' } }) } });
        await waitForAppLoaded(page, { books: 5 });
        await page.goto('index.html#/bookshelf/all');
        await openDisplay(page);
        await expect(page.locator('#sort-order')).toHaveValue('custom');
        await pick(page, 'title');
        await expect(dir(page)).toHaveText('昇順（A→Z）');
        // 同期する物を1つ変えて、保存先へ書かせる
        await page.evaluate(() => window.bookshelf.rateFromUi('B0PS000001', 5));
        await expect.poll(() => JSON.parse(store.get('private/notes.json')).notes.B0PS000001?.rating, { timeout: 15_000 }).toBe(5);
        expect(store.get('private/settings.json')).not.toContain('"title":"desc"');
    });

    test('2台の設定を合わせて保存した時も、保存先に紛れた覚えを手元へ入れない', async ({ page }) => {
        const FILE = 'private/settings.json';
        const hub = createHubStateForTest();
        seedHubDataForTest(hub);
        await seedHubLoginForTest(page, hub, { method: 'hub', library: false });
        await mockHubForTest(page, hub);
        await bootAppForTest(page);
        await waitForHubStartupForTest(page);
        const change = (k, v) => page.evaluate(([k, v]) => { window.bookshelf.userData.settings[k] = v; return window.bookshelf.saveUserData(); }, [k, v]);
        await change('test1132', 'first');
        await waitForHubFileContainsForTest(hub, FILE, 'first');
        // 別の端末が、共通の設定を1つ変え、覚えも紛れ込ませて書いた
        const entry = hub.files.get(FILE);
        hub.files.set(FILE, { ...entry, etag: `${entry.etag}-other`, content: JSON.stringify({ ...JSON.parse(entry.content), other1132: 'theirs', sortDirections: { title: 'desc' } }) });
        await change('test1132', 'second');
        await waitForHubFileContainsForTest(hub, FILE, 'second');
        // 合わせた事の確かめ: 相手が変えた共通の設定は、手元に入っている
        await expect.poll(() => page.evaluate(() => window.bookshelf.userData.settings.other1132)).toBe('theirs');
        expect(await page.evaluate(() => window.bookshelf.userData.settings.sortDirections)).toBeUndefined();
    });

    test('つまみで動かして「元に戻す」: 並びが戻り、並び順ごとの向きは変わらない', async ({ page }) => {
        await page.setViewportSize({ width: 1280, height: 800 });
        await boot(page, { device: { sortOrder: 'title', sortDirection: 'desc', sortDirections: { title: 'desc' } } });
        await openDisplay(page);
        await pick(page, 'custom');
        await page.keyboard.press('Escape');
        await expectShown(page, SHELF);
        const items = page.locator('#bookshelf > .book-item');
        await items.nth(3).hover();
        const from = await items.nth(3).locator('.drag-handle').boundingBox();
        const to = await items.nth(0).boundingBox();
        await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
        await page.mouse.down();
        await page.mouse.move(to.x + to.width / 2, to.y + to.height / 2, { steps: 8 });
        await page.mouse.up();
        await expect.poll(() => shown(page)).not.toEqual(SHELF);
        await page.getByRole('button', { name: '元に戻す' }).click();
        await expectShown(page, SHELF);
        expect(await deviceOf(page)).toMatchObject({ sortOrder: 'custom', sortDirection: 'desc', sortDirections: { title: 'desc' } });
        await openDisplay(page);
        await pick(page, 'title');
        await expectShown(page, BY.titleDesc);
    });
});

// 字の種類が混ざった題。並びは端末の言語で決まる (Intl.Collator)。かなは、ひらがなとカタカナを分けずに五十音。
// 漢字は、日本語では JIS の順 (第一水準はほぼ音読み)、英語では部首と画数の順で、かなの後ろに固まる
const MIXED = ['山の本', 'カメラ', 'zoo', '作品（上）', 'いぬ', '海の本', '10冊', 'あさひ', '愛の本', 'ゼロ', '2冊', '作品（下）', 'アサガオ', 'Apple', 'きつね', '日本の本', '作品 3', '作品 12'];
const KANA = ['アサガオ', 'あさひ', 'いぬ', 'カメラ', 'きつね', 'ゼロ'];
const MIXED_WANT = {
    // 作品（下）が（上）より先に来るのも、漢字の順のため (下＝カ・上＝ジョウ)
    'ja-JP': ['2冊', '10冊', 'Apple', 'zoo', 'アサガオ', 'あさひ', 'いぬ', 'カメラ', 'きつね', 'ゼロ', '愛の本', '海の本', '作品 3', '作品 12', '作品（下）', '作品（上）', '山の本', '日本の本'],
    'en-US': ['2冊', '10冊', 'Apple', 'zoo', 'アサガオ', 'あさひ', 'いぬ', 'カメラ', 'きつね', 'ゼロ', '作品 3', '作品 12', '作品（上）', '作品（下）', '山の本', '愛の本', '日本の本', '海の本'],
};
for (const locale of Object.keys(MIXED_WANT)) {
    test.describe(`字の種類が混ざった題の昇順 (${locale})`, () => {
        test.use({ locale });
        test('数字・英字・かな (五十音)・漢字の順に並ぶ', async ({ page }) => {
            const rows = MIXED.map((t, i) => [`B0SDM000${String(i + 10)}`, t, '著者', i]);
            await boot(page, { rows, order: rows.map((r) => r[0]) });
            await openDisplay(page);
            await pick(page, 'title');
            await expect(dir(page)).toHaveText('昇順（A→Z）');
            const titles = await page.locator('#bookshelf > .book-item .book-title').evaluateAll((els) => els.map((e) => e.textContent.trim()));
            expect(titles.filter((t) => KANA.includes(t))).toEqual(KANA);
            expect(titles).toEqual(MIXED_WANT[locale]);
        });
    });
}

const COMMON = '並び順は、すべての本棚に共通です。';
const HOW = { custom: 'つまみの移動で並び替えができます。', other: '『カスタム順』を選択すると、手動で並べた順に戻ります。' };
const hint = (page) => pop(page).locator('.fp-hint > span:visible');

test.describe('並び順の説明 (#1132 外76)', () => {
    test('カスタム順とほかの順で1文目が替わり、2文目はいつも出る', async ({ page }) => {
        await boot(page);
        await openDisplay(page);
        await expect(hint(page)).toHaveText([HOW.custom, COMMON]);
        for (const v of ['title', 'authors', 'acquiredTime']) {
            await pick(page, v);
            await expect(hint(page)).toHaveText([HOW.other, COMMON]);
        }
        await pick(page, 'custom');
        await expect(hint(page)).toHaveText([HOW.custom, COMMON]);
    });

    test('自動の本棚は共通の1文だけ。別の本棚へ移ると、その本棚の説明になる', async ({ page }) => {
        const narrow = page.viewportSize().width <= 900;
        await bootWithPluginStore(page, { files: { 'private/notes.json': JSON.stringify({ notes: { B0PS000001: { rating: 5, ratedAt: '2026-12-01T00:00:00.000Z' } } }) } });
        await waitForAppLoaded(page, { books: 5 });
        await expect.poll(() => loadedPluginIds(page), { timeout: 30_000 }).toContain('smart-shelves');
        const go = async (id) => {
            if (narrow) await openDrawer(page);
            await page.locator(`#sidebar-bookshelf-tree .tree-node[data-bookshelf-id="${id}"] .bsr-label`).click();
            await expect(page).toHaveURL(new RegExp(`#/bookshelf/${id}$`));
            if (narrow) await expect(page.locator('#sidebar-bookshelf-tree')).not.toBeInViewport();
            await openDisplay(page);
        };
        await go('~favorites');
        await expect(hint(page)).toHaveText([COMMON]);
        await pick(page, 'title');
        await expect(hint(page)).toHaveText([COMMON]);
        await page.locator('#toggle-display').click();
        await expect(pop(page)).toBeHidden();
        await go('all');
        await expect(hint(page)).toHaveText([HOW.other, COMMON]);
    });
});

test.describe('「表示」の面の並べ方 (#1132 この回3・目54)', () => {
    // 面の中の全部の物の場所 (知らせそのものと、絵の中の線は除く)。向きのボタンは字が替わるので、上端と高さだけ
    const places = (page) => pop(page).evaluate((p) => [p, ...p.querySelectorAll('*')].filter((e) => !e.closest('.device-saved-note') && !e.closest('svg') && e.getClientRects().length).map((e) => {
        const r = e.getBoundingClientRect();
        const text = e.closest('#sort-direction');
        return [e.id || e.tagName, r.top, r.height, ...(text ? [] : [r.left, r.width])].join(' ');
    }));
    for (const [width, height] of [[320, 640], [390, 844], [1280, 800]]) {
        test(`幅${width}: 欄は幅いっぱい・向きのボタンは下の行・字は切れない・知らせで動かない`, async ({ page }) => {
            await page.setViewportSize({ width, height });
            await boot(page, { device: { sortOrder: 'title', sortDirection: 'asc' } });
            await openDisplay(page);
            const box = await pop(page).evaluate((p) => {
                const R = (s) => { const r = p.querySelector(s).getBoundingClientRect(); return { l: r.left, r: r.right, t: r.top, b: r.bottom }; };
                return { pop: (({ left, right }) => ({ l: left, r: right }))(p.getBoundingClientRect()), row: R('.fp-sort-row'), sel: R('#sort-order'), cover: R('#cover-size'), dir: R('#sort-direction') };
            });
            expect(box.pop.l).toBeGreaterThanOrEqual(0);
            expect(box.pop.r).toBeLessThanOrEqual(width);
            expect(box.sel.l).toBeCloseTo(box.row.l, 1);
            expect(box.sel.r).toBeCloseTo(box.row.r, 1);
            expect(box.sel.r).toBeCloseTo(box.cover.r, 1);
            expect(box.dir.t).toBeGreaterThanOrEqual(box.sel.b);
            expect(box.dir.l).toBeCloseTo(box.sel.l, 1);

            const acts = {
                sort: () => dir(page).click(),
                view: () => page.locator('#view-seg .rseg[data-view="list"]').click(),
                cover: () => page.locator('#cover-size').selectOption('large'),
            };
            for (const [key, act] of Object.entries(acts)) {
                const note = page.locator(`#${key}-saved-note`);
                await expect(note).toBeHidden();
                const before = await places(page);
                await act();
                await expect(note).toBeVisible();
                await expect(note).toHaveText('この端末に記録しました');
                expect(await places(page), `${key}: 知らせが出た時`).toEqual(before);
                // 知らせは見出しの右に、重ならずに全部見える
                const fit = await note.evaluate((n) => {
                    const row = n.parentElement, title = row.querySelector('.fp-section-title');
                    const range = document.createRange(); range.selectNodeContents(title);
                    const a = range.getBoundingClientRect(), b = n.getBoundingClientRect(), c = row.getBoundingClientRect();
                    return { gap: b.left - a.right, over: b.right - c.right, up: b.top - c.top, down: b.bottom - c.bottom, cut: n.scrollWidth - n.clientWidth };
                });
                expect(fit.gap).toBeGreaterThanOrEqual(0);
                for (const k of ['over', 'down', 'cut']) expect(fit[k], k).toBeLessThanOrEqual(0.5);
                expect(fit.up).toBeGreaterThanOrEqual(-0.5);
                await expect(note).toBeHidden();
                expect(await places(page), `${key}: 知らせが消えた時`).toEqual(before);
            }
            // 面の中に、横へはみ出した字が無い (説明2通り・向きの字4通り)
            for (const v of ['custom', 'title', 'acquiredTime']) {
                await pick(page, v);
                if (v !== 'custom') await dir(page).click();
                const wide = await pop(page).evaluate((p) => [p, ...p.querySelectorAll('*')].filter((e) => e.scrollWidth > e.clientWidth + 1 && e.clientWidth > 0 && getComputedStyle(e).display !== 'inline').map((e) => e.id || e.className));
                expect(wide).toEqual([]);
            }
        });
    }
});
