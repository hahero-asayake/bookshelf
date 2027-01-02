// イシュー#1180 (ADR-280): 本を取り込むページ (#/import)。開く・閉じる・読み直す・設定との行き来が本棚管理のページと同じ事を、
// 同じ操作を2つのページに流し、操作ごとの姿 (URL・下の画面・色・履歴の数) を並べて比べて確かめる。
// 画面の操作だけで書き、アプリの内部は呼ばない。Amazon と中継は作り物で、本物へは繋がない。
import { test, expect, blockExternalForTest } from './helpers/test-base.js';
import { readFileSync } from 'node:fs';
import { waitForAppLoaded } from './helpers/app-misc.js';

const read = (f) => readFileSync(new URL(`../fixtures/${f}`, import.meta.url), 'utf8');
const ITEMS = ['霧の港の地図職人', '駅前の古い時計店', '夜明けまでの航海日誌'].map((title, i) => ({ title, authors: '見本', acquiredTime: Date.UTC(2026, 4, 1 + i), readStatus: 'UNKNOWN', asin: `B0TORI000${i + 1}`, productImage: '' }));
const PAGES = {
    shelves: { face: '#shelves-page', body: '#shelves-page-body', back: '#shelves-page-back', hash: '#/shelves', mark: '#sidebar-manage-bookshelves', command: '本棚を管理' },
    import: { face: '#import-modal', body: '#import-page-body', back: '#import-page-back', hash: '#/import', mark: '#sidebar-add-bookshelf', command: '本を取り込む' },
};

for (const width of [1280, 390]) {
    const phone = width < 901;
    test.describe(`本を取り込むページ 幅${width}`, () => {
        test.use({ viewport: { width, height: 844 }, hasTouch: phone });

        async function start(page, { hash = '#/home', empty = false, hub = null } = {}) {
            await page.addInitScript(([u, l, h]) => {
                if (sessionStorage.getItem('s1180')) return;
                sessionStorage.setItem('s1180', '1');
                if (!u) return;
                localStorage.setItem('virtualBookshelf_userData', u);
                localStorage.setItem('virtualBookshelf_library', l);
                localStorage.setItem('bookshelf_sync', JSON.stringify({ method: 'local', methodChosen: true, ...(h ? { hub: { apiBase: h } } : {}) }));
            }, empty ? [null, null, null] : [read('fixture-userdata.json'), read('fixture-library.json'), hub]);
            await page.goto(`index.html${hash}`);
            await waitForAppLoaded(page);
        }
        const P = PAGES.import;
        const face = (page) => page.locator('#import-modal');
        const settle = (page) => page.waitForTimeout(450); // 段の戻りと着地の後の動きが終わるまで
        const nav = (page, k) => page.locator(`[data-mobile-nav="${k}"]`);
        const drawerOpen = (page) => page.evaluate(() => document.body.classList.contains('drawer-open'));

        // ---- 利用者が押す口
        async function leftColumn(page, kind) {
            if (phone && !(await drawerOpen(page))) await nav(page, 'shelves').click();
            await page.locator(PAGES[kind].mark).click();
            if (kind === 'import') await page.locator('#sidebar-add-menu [data-act="import"]').click();
        }
        async function palette(page, kind) {
            if (phone) await nav(page, 'search').click(); else await page.keyboard.press('Control+k');
            await page.locator('#cmdk-input').fill(PAGES[kind].command);
            await page.locator('.cmdk-item', { hasText: PAGES[kind].command }).first().click();
        }
        async function toLibrarySettings(page) {
            if (phone) await nav(page, 'settings').click(); else await page.locator('#sidebar-settings').click();
            await page.locator('#settings-master .settings-cat[data-cat="library-section"]').click();
            await expect(page.locator('#import-kindle')).toBeVisible();
        }
        const pressSettings = (page) => (phone ? nav(page, 'settings') : page.locator('#sidebar-settings')).click();
        const pressHome = (page) => (phone ? nav(page, 'home') : page.locator('.sidebar-brand')).click();
        const pressBack = async (page, kind) => { if (phone) await page.locator(PAGES[kind].back).click(); else await page.keyboard.press('Escape'); };

        // 操作の後の姿。ページごとに違う名前 (URL・色を付けるボタン) は「このページ」に置き換える
        const look = (page, kind) => page.evaluate((p) => {
            const on = (s) => { const e = document.querySelector(s); return !!e && e.classList.contains('show') && e.getClientRects().length > 0; };
            const act = (s) => !!document.querySelector(s)?.classList.contains('is-active');
            return {
                ページ: on(p.face), URL: location.hash === p.hash ? 'このページ' : location.hash, 設定: on('#settings-modal'),
                節: document.querySelector('#import-kindle').getClientRects().length > 0, 引き出し: document.body.classList.contains('drawer-open'),
                下の画面: document.body.classList.contains('app-view-main') ? 'ホーム' : '本棚', 履歴: history.length,
                色: act(p.mark), 設定の色: act('#sidebar-settings'), 下のメニュー: [...document.querySelectorAll('[data-mobile-nav].is-active')].map((e) => e.dataset.mobileNav).join(','),
            };
        }, PAGES[kind]);

        // 同じ操作を本棚管理と本を取り込むページに流し、どの操作の後も同じ姿か
        function same(name, steps, opts = {}) {
            test(name, async ({ page, context }) => {
                test.slow();
                const run = async (p, kind) => {
                    await start(p, { hash: opts.direct ? PAGES[kind].hash : '#/home', empty: !!opts.empty });
                    const log = [];
                    if (opts.direct) { await settle(p); log.push(['直に開く', await look(p, kind)]); }
                    for (const [label, f] of steps) { await f(p, kind); await settle(p); log.push([label, await look(p, kind)]); }
                    return log;
                };
                const shelves = await run(page, 'shelves');
                const other = await context.newPage();
                const imp = await run(other, 'import');
                expect(imp).toEqual(shelves);
                await opts.check?.(Object.fromEntries(imp), imp);
            });
        }
        const open = ['開く', leftColumn], back = ['戻る', (p) => p.goBack()], again = ['もう一度戻る', (p) => p.goBack()];
        const reload = ['読み直す', async (p) => { await p.reload(); await waitForAppLoaded(p); }];

        same('開いて「戻る」: 色はページが開いている間だけ', [open, back], { check: (r) => {
            expect(r['開く']).toMatchObject({ ページ: true, URL: 'このページ', 色: true });
            expect(r['戻る']).toMatchObject({ ページ: false, 色: false, 下の画面: 'ホーム' });
        } });
        same(phone ? '開いて「←」' : '開いて Esc', [open, ['閉じる', pressBack], ['もう一度開く', leftColumn], back], { check: (r) => expect(r['閉じる']).toMatchObject({ ページ: false, 下の画面: 'ホーム' }) });
        same('読み直しても同じページ。戻ると前の画面', [open, reload, back], { check: (r) => {
            expect(r['読み直す']).toMatchObject({ ページ: true, URL: 'このページ', 色: true });
            expect(r['戻る']).toMatchObject({ ページ: false, 下の画面: 'ホーム' });
        } });
        same('URL を直に開き、読み直して閉じると、すべての本', [reload, ['閉じる', pressBack]], { direct: true, check: (r) => {
            expect(r['直に開く']).toMatchObject({ ページ: true, URL: 'このページ' });
            expect(r['閉じる']).toMatchObject({ ページ: false, URL: '#/bookshelf/all' });
        } });
        same('設定の「蔵書」の上で「設定」を押すと、ページだけが閉じる', [['蔵書', toLibrarySettings], open, ['設定', pressSettings], back], { check: (r) => {
            expect(r['開く']).toMatchObject({ ページ: true, 設定の色: false });
            expect(r['設定']).toMatchObject({ ページ: false, 設定: true, 節: true });
        } });
        same('設定の「蔵書」の上で読み直すと残り、戻ると「蔵書」', [['蔵書', toLibrarySettings], open, reload, back, again], { check: (r) => {
            expect(r['読み直す']).toMatchObject({ ページ: true });
            expect(r['戻る']).toMatchObject({ ページ: false, 設定: true, 節: true });
        } });
        // 節の段が無い設定 (ホームの手順の箱から節へ直に開いた時) の上でも、ページが残らない
        same('節へ直に開いた設定の上で「設定」を押すと、ページだけが閉じる', [['節', (p) => p.locator('#dashboard-welcome [data-dw="sync"]').click()], open, ['設定', pressSettings], back], { empty: true, check: (r) => {
            expect(r['開く']).toMatchObject({ ページ: true });
            expect(r['設定']).toMatchObject({ ページ: false, 設定: true });
            expect(r['戻る']).toMatchObject({ 設定: false, 下の画面: 'ホーム' });
        } });
        same('ページから設定を開いて戻る', [open, ['設定', pressSettings], back, again], { check: (r) => {
            expect(r['設定']).toMatchObject({ 設定: true });
            expect(r['戻る']).toMatchObject({ ページ: true, 設定: false, URL: 'このページ' });
        } });
        same('ページから設定を開き、入口を押すと、下のページへ戻る', [open, ['設定', pressSettings], ['もう一度開く', leftColumn], back], { check: (r) => {
            expect(r['もう一度開く']).toMatchObject({ ページ: true, 設定: false });
            expect(r['戻る']).toMatchObject({ ページ: false, 下の画面: 'ホーム' });
        } });
        same('ホームへ移って戻る', [['本棚', async (p) => { if (phone) await nav(p, 'shelves').click(); await p.locator('#sidebar-bookshelf-tree [data-bookshelf-id="all"] .bsr-label').click(); }], open, ['ホーム', pressHome], back], { check: (r) => {
            expect(r['ホーム']).toMatchObject({ ページ: false, 下の画面: 'ホーム' });
            expect(r['戻る']).toMatchObject({ ページ: false, 下の画面: '本棚' });
        } });
        same('検索の窓から開いて戻る。開いたまま、もう一度検索の窓から', [['検索', palette], back, ['検索2', palette], ['検索3', palette], again], { check: (r) => {
            expect(r['検索3']).toMatchObject({ ページ: true });
            expect(r['もう一度戻る']).toMatchObject({ ページ: false, 下の画面: 'ホーム' });
        } });
        same('開いたまま、もう一度左の列から', [open, ['もう一度開く', leftColumn], back], { check: (r) => {
            expect(r['もう一度開く']).toMatchObject({ ページ: true, 引き出し: false });
            expect(r['戻る']).toMatchObject({ ページ: false, 下の画面: 'ホーム' });
        } });
        same('「進む」で開き直る', [open, back, ['進む', (p) => p.goForward()], again], { check: (r) => expect(r['進む']).toMatchObject({ ページ: true, URL: 'このページ', 色: true }) });
        if (phone) same('ページの上で引き出しを開いて戻る', [open, ['引き出し', (p) => nav(p, 'shelves').click()], back], { check: (r) => expect(r['戻る']).toMatchObject({ ページ: true, 引き出し: false }) });

        test('帯・「←」・白い箱が本棚管理と同じ所に在る。×は無い', async ({ page }) => {
            const box = (kind) => page.evaluate((p) => {
                const r = (e) => { if (!e || !e.getClientRects().length) return null; const q = e.getBoundingClientRect(); return [q.left, q.top, q.width].map(Math.round); };
                const f = document.querySelector(p.face), h = f.querySelector('.shelves-head');
                return { 面: r(f), 帯: [...r(h), Math.round(h.getBoundingClientRect().height)], 戻る: r(document.querySelector(p.back)), 印: r(h.querySelector('.shelves-head-icon')), 題の左: r(h.querySelector('h2'))[0], 箱: r([...document.querySelectorAll(`${p.body} > div, ${p.body} > div > div`)].find((e) => getComputedStyle(e).borderTopWidth === '1px')) };
            }, PAGES[kind]);
            await start(page);
            await leftColumn(page, 'shelves');
            await expect(page.locator('#shelves-page .shelf-row').first()).toBeVisible();
            const a = await box('shelves');
            await leftColumn(page, 'import');
            await expect(face(page)).toBeVisible();
            const b = await box('import');
            expect(b).toEqual(a);
            expect(b.題の左).toBe(phone ? 52 : 268);
            expect(b.箱).toEqual(phone ? [16, 72, 358] : [370, 76, 760]);
            expect(b.戻る).toEqual(phone ? [8, 10, 36] : null);
            await expect(face(page).locator('.modal-close')).toHaveCount(0);
            if (phone) await expect(page.locator(P.back)).toHaveAccessibleName('前の画面へ戻る');
            // 2つのページを重ねた後にホームへ移っても、どちらも残らず、段も余らない
            await pressHome(page);
            await expect(face(page)).toBeHidden();
            await expect(page.locator('#shelves-page')).toBeHidden();
            await expect(page).toHaveURL(/#\/?(home)?$|index\.html$/);
        });

        test('開く口: 本棚の「…」・設定の「蔵書」・0冊のホームの手順の箱・0冊の本棚', async ({ page, context }) => {
            const opened = async (p) => { await expect(face(p)).toBeVisible(); await expect(p).toHaveURL(/#\/import$/); await expect(p.locator('#import-modal .import-options')).toBeVisible(); };
            const goBack = async (p, url) => { await p.goBack(); await expect(face(p)).toBeHidden(); await expect(p).toHaveURL(url); };
            await start(page, { hash: '#/bookshelf/all' });
            await page.locator('#shelf-more').click();
            await page.locator('#shelf-more-menu [data-act="import"]').click();
            await opened(page);
            await goBack(page, /#\/bookshelf\/all$/);
            await toLibrarySettings(page);
            await page.locator('#import-kindle').click();
            await opened(page);
            await goBack(page, /#\/settings$/);
            await expect(page.locator('#import-kindle')).toBeVisible();
            await page.locator('#import-kindle').click();
            await opened(page);
            await settle(page);
            await pressBack(page, 'import'); // 「←」・Esc でも設定へ戻る
            await expect(face(page)).toBeHidden();
            await expect(page.locator('#import-kindle')).toBeVisible();

            const fresh = await context.browser().newContext({ viewport: page.viewportSize(), baseURL: `${new URL(page.url()).origin}/`, serviceWorkers: 'block' });
            await blockExternalForTest(fresh);
            const other = await fresh.newPage();
            await start(other, { empty: true });
            await other.locator('#dashboard-welcome [data-dw="import"]').click();
            await opened(other);
            await goBack(other, /index\.html(#\/?(home)?)?$/);
            if (phone) await nav(other, 'shelves').click();
            await other.locator('#sidebar-bookshelf-tree [data-bookshelf-id="all"] .bsr-label').click();
            await other.locator('#bookshelf button', { hasText: '本を取り込む' }).click();
            await opened(other);
            await goBack(other, /#\/bookshelf\/all$/);
            await fresh.close();
        });

        async function paste(page) {
            const d = page.locator('#import-method-data');
            if (!(await d.evaluate((e) => e.open))) await d.locator('> summary').click();
            await page.locator('#kindle-paste-input').fill(JSON.stringify(ITEMS));
            await page.locator('#import-from-paste').click();
            await expect(page.locator('#book-list .book-selection-item')).toHaveCount(3);
        }
        const savedTitles = (page) => page.evaluate(() => JSON.parse(localStorage.getItem('virtualBookshelf_library')).books.map((b) => b.title));

        test('選んでいる途中で入口をもう一度押しても、一覧と印が消えない', async ({ page }) => {
            await start(page);
            await leftColumn(page, 'import');
            await paste(page);
            await page.locator('#book-0').check();
            await page.locator('#book-2').check();
            const kept = async () => {
                await settle(page);
                await expect(page.locator('#book-selection')).toBeVisible();
                await expect(page.locator('#book-0')).toBeChecked();
                await expect(page.locator('#book-1')).not.toBeChecked();
                await expect(page.locator('#book-2')).toBeChecked();
            };
            await leftColumn(page, 'import'); // 左の列の「＋」
            await kept();
            await palette(page, 'import'); // 検索の窓
            await kept();
            await toLibrarySettings(page); // 設定から戻った時
            await page.locator('#import-kindle').click();
            await expect(page.locator('#settings-modal')).toBeHidden();
            await kept();
            await pressSettings(page);
            await settle(page);
            await page.goBack();
            await kept();
            await page.goBack(); // 段が余らない
            await expect(face(page)).toBeHidden();
            await expect(page.locator('body')).toHaveClass(/app-view-main/);
        });

        test('開く → 貼る → 選ぶ → 取り込み終える → 読み直しても残る', async ({ page }) => {
            await start(page);
            await leftColumn(page, 'import');
            await paste(page);
            await page.locator('#book-0').check();
            await page.locator('#book-2').check();
            await page.locator('#import-selected-books').click();
            await expect(page.locator('#import-results .stat-value.success')).toHaveText('2');
            await expect(page).toHaveURL(/#\/import$/);
            await expect.poll(() => savedTitles(page)).toEqual(expect.arrayContaining([ITEMS[0].title, ITEMS[2].title]));
            await reload[1](page);
            await expect(page.locator('#import-modal .import-options')).toBeVisible(); // 読み直すと手順の所から
            await expect(page.locator('#import-results')).toBeHidden();
            const titles = await savedTitles(page);
            expect(titles).toEqual(expect.arrayContaining([ITEMS[0].title, ITEMS[2].title]));
            expect(titles).not.toContain(ITEMS[1].title);
            await page.goBack();
            await expect(face(page)).toBeHidden();
        });

        test('待っている間にほかの画面へ移っても、届くとページが開いて選べる', async ({ page, context }) => {
            const CORS = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' };
            const box = new Map();
            await page.route((u) => /\/kindle\/relay(\/|$)/.test(u.pathname), (r) => {
                if (r.request().method() === 'OPTIONS') return r.fulfill({ status: 204, headers: CORS });
                const id = new URL(r.request().url()).pathname.split('/').pop(), items = box.get(id) || null;
                box.delete(id);
                return r.fulfill({ status: 200, headers: CORS, contentType: 'application/json', body: JSON.stringify(items ? { items } : {}) });
            });
            await context.route(/^https:\/\/www\.amazon\.co\.jp\//, (r) => r.fulfill({ status: 200, contentType: 'text/html', body: '<title>模擬の Amazon</title>' }));
            await start(page, { hub: 'https://hub.example.test' });
            await leftColumn(page, 'import');
            const popupP = page.waitForEvent('popup');
            await page.locator('#open-amazon-for-import').click();
            const popup = await popupP;
            await popup.waitForURL(/bs_relay=/);
            const id = new URL(popup.url()).searchParams.get('bs_relay');
            await popup.close();
            await pressHome(page);
            await expect(face(page)).toBeHidden();
            box.set(id, ITEMS);
            await expect(page.locator('#book-list .book-selection-item')).toHaveCount(3, { timeout: 20_000 });
            await expect(face(page)).toBeVisible();
            await expect(page).toHaveURL(/#\/import$/);
            await expect(page.locator(P.mark)).toHaveClass(/is-active/);
            await page.locator('#book-1').check();
            await page.locator('#import-selected-books').click();
            await expect(page.locator('#import-results .stat-value.success')).toHaveText('1');
            await page.goBack();
            await expect(face(page)).toBeHidden();
            await expect(page.locator('body')).toHaveClass(/app-view-main/);
        });
    });
}
