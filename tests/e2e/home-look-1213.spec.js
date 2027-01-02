// イシュー#1213: ホームの形と字 (設計書24 の R-2〜R-4・R-7 の順3)。
// 左右の空きは同じ実行の中で測った本棚管理の箱と比べる。1280 の座標は、直す前の画面から取った値 (WIDE) のまま変わらない事を見る。
import { test, expect } from './helpers/test-base.js';
import { createHomeStore, openHome, reopen, shownIds } from './helpers/home-stores.js';
import { cardOf, slotOf } from './helpers/home-ops.js';
import { failHubWritesForTest } from './helpers/gate-hub.js';
import { waitForAppLoaded } from './helpers/app-misc.js';

test.use({ actionTimeout: 10_000, locale: 'ja-JP', timezoneId: 'Asia/Tokyo' });
const note = (name, v) => console.log(`LOOK1213 ${test.info().project.name} ${test.info().title} | ${name} ${JSON.stringify(v)}`);
const LIGHT_BG = 'rgb(255, 255, 255)';
// 直す前の 1280 の [左, 幅]
const WIDE = { 見出し: [239.2, 701.6], 列: [239.2, 701.6], 手順の箱: [239.2, 701.6] };
const COUNTERS = ['counter-total', 'counter-shelves', 'counter-this-month', 'counter-unrated'];
const mainWith = (widgets) => ({ home: { widgets } });
const memoFile = (text) => ({ v: 1, text, at: '2026-12-19T00:00:00.000Z' });
const PM = 'plugins/widget-pack/data/';
const COVER = '<svg xmlns="http://www.w3.org/2000/svg" width="200" height="300"><rect width="200" height="300" fill="#8899aa"/></svg>';
const isCover = (u) => /(media-amazon|images-amazon|ssl-images)/.test(u.hostname);
const covers = (page, missing = []) => page.route(isCover, (r) => (missing.some((a) => r.request().url().includes(a)) ? r.fulfill({ status: 404, body: '' }) : r.fulfill({ contentType: 'image/svg+xml', body: COVER })));

async function open(page, opts) {
    await covers(page);
    const store = createHomeStore('hub', opts);
    await openHome(page, store);
    return store;
}
const edges = (loc) => loc.evaluate((e) => { const r = e.getBoundingClientRect(), s = getComputedStyle(e); return [r.left, r.width].map((v) => Math.round(v * 10) / 10).concat(s.display === 'none' ? ['隠れている'] : []); });
const near = (got, want, name) => got.forEach((v, i) => expect(Math.abs(v - want[i]), `${name} の${i ? '幅' : '左'} ${v} と ${want[i]}`).toBeLessThanOrEqual(1));
const noSideScroll = (page) => page.evaluate(() => { const e = document.querySelector('#view-main') || document.scrollingElement; return Math.max(0, e.scrollWidth - e.clientWidth, document.documentElement.scrollWidth - document.documentElement.clientWidth); });

/** 見えている字 (入れ子の名前・title・aria-label も) */
const seenText = (page) => page.evaluate(() => [document.body.innerText, ...[...document.querySelectorAll('[title],[aria-label]')].filter((e) => e.getClientRects().length).flatMap((e) => [e.title, e.getAttribute('aria-label') || ''])].join('\n'));
const OLD = ['読了日か★の日が無い', '手に入れた順', '年別取得', 'ここに戻す', 'このメモを消しますか？', 'メモを消せませんでした。'];
async function noOldWords(page, more = []) {
    const t = await seenText(page);
    expect([...OLD, ...more].filter((w) => t.includes(w)), '前の字').toEqual([]);
}

async function openSettings(page, id) {
    await cardOf(page, id).locator('.widget-menu-btn').click();
    await page.locator('#widget-op-menu').getByRole('menuitem', { name: '設定' }).click();
    await expect(page.locator('.widget-settings-panel')).toBeVisible();
}
async function openPicker(page) {
    await page.locator('#dashboard-home-menu-btn').click();
    await page.locator('#dashboard-menu-add').click();
    await expect(page.locator('#widget-picker-overlay')).toBeVisible();
}

/** 字と地の比。地は親まで重ねた色。on は地に足す色 (選んだ範囲) の要素。終わりが ::selection の時は、ブラウザの選択の色 */
const ratioIn = (page, root, on = null) => page.evaluate(([root, on]) => {
    const c = Object.assign(document.createElement('canvas'), { width: 1, height: 1 }).getContext('2d', { willReadFrequently: true });
    const px = (layers) => { c.clearRect(0, 0, 1, 1); for (const l of layers) { c.fillStyle = l; c.fillRect(0, 0, 1, 1); } return [...c.getImageData(0, 0, 1, 1).data].slice(0, 3); };
    const lum = (p) => { const f = p.map((v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }); return 0.2126 * f[0] + 0.7152 * f[1] + 0.0722 * f[2]; };
    const ratio = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((m, n) => n - m); return Math.round((x + 0.05) / (y + 0.05) * 100) / 100; };
    const bgs = (e) => { const l = []; for (; e; e = e.parentElement) l.unshift(getComputedStyle(e).backgroundColor); return ['#fff', ...l]; };
    const el = document.querySelector(root), out = {}, tw = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    while (tw.nextNode()) {
        const e = tw.currentNode.parentElement;
        if (!tw.currentNode.data.trim() || tw.currentNode.data === '\u200b' || !e.getClientRects().length || e.closest('.CodeMirror-measure')) continue;
        const cs = getComputedStyle(e);
        const base = on ? [...bgs(el), getComputedStyle(document.querySelector(on.replace('::selection', '')), on.endsWith('::selection') ? '::selection' : null).backgroundColor, ...(e.classList.contains('cm-comment') ? [cs.backgroundColor] : [])] : bgs(e);
        const fg = px([...base, cs.color]), r = ratio(fg, px(base));
        const k = (/cm-/.test(e.className) && e.className.replace(/cm-formatting\S*\s?/g, '').trim()) || '本文';
        if (!out[k] || out[k][0] > r) out[k] = [r, fg.join(), px(base).join()];
    }
    return out;
}, [root, on]);
const low = (m) => Object.entries(m).filter(([, v]) => v[0] < 4.5).map(([k, v]) => `${k} ${v[0]}`);

const MD = '## はじめに\n\n本文の見本です。**太字**と*斜め*と~~消した字~~と`コード`。\n\n- 箇条書き\n\n1. 番号付き\n\n> 引用の文\n\n[リンク](https://example.com "題")\n\nhttps://example.com/a\n\n<b class="x">印</b>\n\n---\n\n```\nまとまったコード\n```\n';
// 明るい配色の字の色 (直す前の画面から取った値)
const LIGHT_INK = {
    'cm-attribute': '121,93,163', 'cm-comment': '0,0,0', 'cm-em': '0,0,0', 'cm-header cm-header-2': '0,0,0', 'cm-hr': '0,0,0',
    'cm-link': '127,140,141', 'cm-quote cm-quote-1': '127,140,141', 'cm-strikethrough': '0,0,0', 'cm-string': '24,54,145', 'cm-string cm-url': '170,178,179',
    'cm-strong': '0,0,0', 'cm-tag': '99,163,92', 'cm-tag cm-bracket': '99,163,92', 'cm-variable-2': '0,0,0', '本文': '0,0,0',
};

for (const W of [{ width: 390, height: 844 }, { width: 1280, height: 900 }]) {
    const phone = W.width <= 900;
    test.describe(`ホームの形と字 ${W.width}`, () => {
        test.use({ viewport: W, hasTouch: phone });

        // ===== 左右の空き =====
        test('見出しと列の左右が、本棚管理の箱と同じ (スマホは左16・幅358)。横にはみ出さない', async ({ page }) => {
            await open(page);
            const got = { 見出し: await edges(page.locator('.dashboard-toolbar')), 列: await edges(page.locator('#dashboard-grid')) };
            note('ホーム', { ...got, はみ出し: await noSideScroll(page) });
            expect(await noSideScroll(page)).toBe(0);
            if (!phone) { near(got.見出し, WIDE.見出し, '見出し'); near(got.列, WIDE.列, '列'); return; }
            await page.locator('[data-mobile-nav="shelves"]').click();
            await page.locator('#sidebar-manage-bookshelves').click();
            await expect(page.locator('#shelves-page .shelf-row').first()).toBeVisible();
            await expect.poll(async () => (await edges(page.locator('#bookshelves-list')))[0]).toBe(16);
            const manage = await edges(page.locator('#bookshelves-list'));
            expect(manage).toEqual([16, 358]);
            near(got.見出し, manage, '見出し');
            near(got.列, manage, '列');
        });
        test('初めて開いた人の手順の箱の左右も同じ', async ({ page }) => {
            await page.goto('index.html');
            await waitForAppLoaded(page, { books: 0 });
            await expect(page.locator('#dashboard-welcome')).toBeVisible();
            const got = await edges(page.locator('#dashboard-welcome'));
            note('手順の箱', { got, はみ出し: await noSideScroll(page) });
            expect(await noSideScroll(page)).toBe(0);
            near(got, phone ? [16, 358] : WIDE.手順の箱, '手順の箱');
        });

        // ===== 数だけのウィジェット =====
        test('数だけのウィジェット4つは、触れても・中に焦点が在っても・指で触れた後も、地の色が同じ', async ({ page }) => {
            await open(page, { home: { widgets: COUNTERS.map((id) => ({ id, span: 3, spanMobile: 'half' })) } });
            await expect.poll(() => shownIds(page)).toEqual(COUNTERS);
            const got = {};
            for (const id of COUNTERS) {
                const card = cardOf(page, id), bg = async () => { await page.waitForTimeout(250); return card.evaluate((e) => getComputedStyle(e).backgroundColor); };
                await page.mouse.move(2, 2);
                const a = { ふだん: await bg() };
                await card.hover({ position: { x: 20, y: 60 } });
                a.触れた時 = await bg();
                await page.mouse.move(2, 2);
                await card.locator('.widget-menu-btn').focus();
                a.焦点 = await bg();
                await page.evaluate(() => document.activeElement.blur());
                if (phone) { await card.tap({ position: { x: 20, y: 60 } }); a.指の後 = await bg(); }
                got[id] = a;
            }
            note('地の色', got);
            for (const id of COUNTERS) for (const [k, v] of Object.entries(got[id])) expect.soft(v, `${id} ${k}`).toBe(LIGHT_BG);
        });

        // ===== 足す窓 =====
        test('足す窓: 大きさを選んで減った時だけ、一覧の下に1文が出る。1つ目の大きさは「標準」', async ({ page }) => {
            await open(page);
            await openPicker(page);
            const pop = page.locator('#widget-picker-overlay'), items = pop.locator('.widget-picker-item');
            const line = pop.getByText('この大きさで置けないウィジェットは、出していません。', { exact: true });
            await expect(items).toHaveCount(14);
            await expect.soft(pop.locator('.wps-btn').first()).toHaveText('標準');
            await expect.soft(line).toBeHidden();
            const seen = () => items.evaluateAll((els) => els.filter((e) => e.getClientRects().length).length);
            for (const b of await pop.locator('.wps-btn').all()) {
                await b.click();
                const n = await seen();
                note('大きさ', { 名前: await b.textContent(), 出ている数: n });
                if (n < 14 && await b.getAttribute('data-size') !== 'auto') {
                    await expect.soft(line).toBeVisible();
                    if (!(await line.count())) continue;
                    const box = await line.boundingBox(), grid = await pop.locator('.widget-picker-grid').boundingBox();
                    expect.soft(box.y).toBeGreaterThanOrEqual(grid.y + grid.height - 1);
                } else await expect.soft(line).toBeHidden();
            }
            await pop.locator('.wps-btn[data-size="auto"]').click();
            await expect.soft(line).toBeHidden();
        });
        test('足す窓: 最初に開いた時から、14個とも絵が出る (字の代わりが0)', async ({ page }) => {
            // 字の代わりも svg (中に text) なので、text が在れば絵ではない。
            // 絵のファイルが届く前に窓を開いた時に、届いた後も字の代わりが残らない事を見る (先に届いていれば、初めから絵になる)
            let release;
            const gate = new Promise((ok) => { release = ok; });
            await page.route(/\/lucide\/.*\.svg/, async (r) => { await gate; return r.fallback(); });
            await open(page);
            await openPicker(page);
            const before = page.locator('#widget-picker-overlay .wpi-icon');
            note('届く前の字の代わり', await before.evaluateAll((els) => els.filter((e) => !e.querySelector('svg') || e.querySelector('svg text')).map((e) => `${e.parentElement.dataset.wid}「${e.textContent.trim()}」`)));
            release();
            const icons = page.locator('#widget-picker-overlay .widget-picker-item .wpi-icon');
            await expect(icons).toHaveCount(14);
            const noSvg = () => icons.evaluateAll((els) => els.filter((e) => !e.querySelector('svg') || e.querySelector('svg text')).map((e) => `${e.parentElement.dataset.wid}「${e.textContent.trim()}」`));
            await page.waitForTimeout(1500);
            note('字の代わり', await noSvg());
            expect(await noSvg()).toEqual([]);
        });

        // ===== 設定の面の「保存済み」 =====
        const SET = { home: { widgets: [{ id: 'year-goal', span: 6 }, { id: 'heading', span: 12, config: { text: '読書の記録' } }, { id: 'bookshelf-highlights', span: 12 }] } };
        const saved = (page) => page.locator('.widget-settings-panel').getByText('保存済み', { exact: true });
        test('設定の面: 冊数・見出しの文・出す本棚のどれも、保存すると欄の名前の横に「保存済み」が出て、次に打つと消える', async ({ page }) => {
            await open(page, SET);
            for (const [id, name, a, b] of [['year-goal', '目標の冊数', '50', '5'], ['heading', '見出しの文', '今年の本', '今年']]) {
                await openSettings(page, id);
                await expect(saved(page)).toBeHidden();
                const box = page.locator('.widget-settings-panel').getByLabel(name);
                await box.fill(a); await box.press('Tab');
                await expect.soft(saved(page), name).toBeVisible();
                if (await saved(page).isVisible()) {
                    const s = await saved(page).evaluate((e) => { const c = getComputedStyle(e); return [c.fontSize, c.color]; });
                    expect.soft(s).toEqual(['13px', 'rgb(91, 98, 112)']);
                    // 保存の後にホームが描き直されて面の置き場が動くので、2つの位置は同じ時に読む
                    const gap = await saved(page).evaluate((e) => { const mid = (x) => { const r = x.getBoundingClientRect(); return r.top + r.height / 2; }; return Math.abs(mid(e) - mid(e.closest('.wst-label'))); });
                    expect.soft(gap, '欄の名前と同じ行').toBeLessThanOrEqual(4);
                }
                await box.fill(b);
                await expect.soft(saved(page), `${name} 次に打った時`).toBeHidden();
                await page.keyboard.press('Escape');
                await expect(page.locator('.widget-settings-panel')).toHaveCount(0);
            }
            await openSettings(page, 'bookshelf-highlights');
            await page.locator('.widget-settings-panel input[type="checkbox"]').first().check();
            await expect.soft(saved(page), '出す本棚').toBeVisible();
        });
        test('設定の面: 誤りの字が出ている時と、保存の失敗の行が在る間は「保存済み」が出ない', async ({ page }) => {
            const store = await open(page, SET);
            await openSettings(page, 'year-goal');
            const box = page.locator('.widget-settings-panel').getByLabel('目標の冊数');
            await box.fill('50'); await box.press('Tab');
            await expect.soft(saved(page)).toBeVisible();
            await box.fill('-3'); await box.press('Tab');
            await expect(page.locator('.wst-error')).toBeVisible();
            await expect(saved(page)).toBeHidden();
            failHubWritesForTest(store.state);
            await box.fill('60'); await box.press('Tab');
            await expect(page.locator('#app-status-bar [data-sync-failure]')).toBeVisible({ timeout: 30_000 });
            await expect(saved(page)).toBeHidden();
            await box.fill('61'); await box.press('Tab');
            await page.waitForTimeout(800);
            await expect(saved(page)).toBeHidden();
        });

        // ===== 表紙の無い本 =====
        test('「最近追加した本」: 表紙の在る本・絵が無い本・絵が取れない本の高さが同じで、題が2行とも見える', async ({ page }) => {
            await covers(page, ['B0LOOK0002']);
            const long = '二行に折り返す長い題の本の見本です';
            const books = ['B0LOOK0001', 'B0LOOK0002', 'B0LOOK0003'].map((asin, i) => ({ asin, title: `${long}${i}`, authors: '著者', acquiredTime: 1700000000000 + i, readStatus: 'UNKNOWN', productImage: '', source: 'fixture', addedDate: 1700000000000 + i }));
            await page.unroute(isCover);
            await covers(page, ['B0LOOK0002']);
            const store = createHomeStore('hub', { books, home: { widgets: [{ id: 'recent-books', span: 12, spanMobile: 'full' }] } });
            await openHome(page, store);
            const row = page.locator('.widget-book-row');
            await expect(row.locator('.cover-fallback')).toHaveCount(1);
            // 番号も絵の置き場も無い本は、画面の道では作れない (登録に番号が要る)。同じ描き方の関数で1枚足す
            await row.evaluate((e, title) => e.insertAdjacentHTML('beforeend', window.BookList.recentCellHtml({ asin: 'none', title }, { hasCoverImage: () => false })), `${long}4`);
            const got = await row.locator('.widget-book-cell').evaluateAll((els) => els.map((e) => {
                const t = e.querySelector('.widget-book-cell-title'), p = e.firstElementChild, r = (x) => { const b = x.getBoundingClientRect(); return [b.width, b.height].map((v) => Math.round(v * 10) / 10); };
                return { 絵: p.tagName === 'IMG' ? '在る' : p.className, 枠: r(e), 絵の枠: r(p), 題の高さ: r(t)[1], 題の行: Math.round(t.getBoundingClientRect().height / parseFloat(getComputedStyle(t).lineHeight) * 10) / 10 };
            }));
            note('本', got);
            expect(got).toHaveLength(4);
            for (const g of got) {
                expect.soft(g.枠[1], `${g.絵} の枠の高さ`).toBe(got.find((x) => x.絵 === '在る').枠[1]);
                expect.soft(g.絵の枠, `${g.絵} の絵`).toEqual([64, 96]);
                expect.soft(g.題の行, `${g.絵} の題の行`).toBeGreaterThanOrEqual(1.9);
            }
        });

        // ===== 字 =====
        test('年間読書目標・積読・統計の字: 後の字が出て、前の字が0件', async ({ page }) => {
            const notes = { notes: { B000000001: { readMark: 'unknown' }, B000000002: { memo: 'ひとこと' } } };
            await open(page, { home: { widgets: [{ id: 'year-goal', span: 6 }, { id: 'unread', span: 6 }, { id: 'unshelved', span: 6 }, { id: 'memo-books', span: 6 }, { id: 'reading-stats', span: 12 }] }, files: { 'private/notes.json': notes, 'private/bookshelves.json': { bookshelves: [{ internalId: 'fixall001', slug: 'all', name: 'すべて', isSpecial: true }, { internalId: 'fixshelf01', slug: 'fixshelf', name: 'テスト本棚' }] }, 'private/bookshelves/fixshelf.json': { books: ['B000000003'] } } });
            await expect(cardOf(page, 'year-goal').locator('.wp-note')).toBeVisible();
            await expect.soft(cardOf(page, 'year-goal').locator('.wp-note')).toHaveText(/^読み終えた本のうち、読了日が無い \d+冊は数えていません。$/);
            for (const id of ['unread', 'unshelved', 'memo-books']) await expect.soft(cardOf(page, id).locator('.wp-sub').first(), id).toHaveText('並び：購入日');
            await expect.soft(cardOf(page, 'reading-stats').getByText('購入した年', { exact: true })).toBeVisible();
            await noOldWords(page);
        });
        test('外したメモの字: ［元に戻す］［削除する］・確かめる箱・失敗の知らせ', async ({ page }) => {
            const widgets = [{ id: 'pinned-memo', span: 6, spanMobile: 'full', config: { memo: 'main' } }, { id: 'pinned-memo', span: 6, spanMobile: 'full', config: { memo: 'm3' } }];
            await open(page, { home: { widgets }, files: { [`${PM}pinned-memo.json`]: memoFile('主の本文'), [`${PM}pinned-memo-m2.json`]: memoFile('外した二枚目の本文') } });
            const entry = page.locator('.wp-pm-removed:visible');
            await expect(entry).toBeVisible({ timeout: 20_000 });
            await entry.click();
            const row = page.locator('.wp-pm-removed-row').first();
            await expect.soft(row.locator('.wp-pm-restore')).toHaveText('元に戻す');
            await expect.soft(row.locator('.wp-pm-delete')).toHaveText('削除する');
            await row.locator('.wp-pm-delete').click();
            await expect.soft(page.locator('.cfm-title')).toHaveText('このメモを削除しますか？');
            await expect.soft(page.locator('.cfm-ok')).toHaveText('削除する');
            await noOldWords(page);
            await page.route((u) => u.hostname === 'mockhub.test', (r) => (['GET', 'HEAD', 'OPTIONS'].includes(r.request().method()) ? r.fallback() : r.fulfill({ status: 500, json: { error: 'x' } })));
            await page.locator('.cfm-ok').click();
            await expect(page.locator('.toast').filter({ hasText: 'メモを' }).first()).toBeVisible({ timeout: 20_000 });
            await expect.soft(page.locator('.toast').filter({ hasText: 'メモを削除できませんでした。' }).first()).toBeVisible();
            await noOldWords(page);
        });

        // ===== 左の列の［管理］ =====
        test('左の列の［管理］の字の比が、ふだん・触れた時・開いている時のどれも4.5以上', async ({ page }) => {
            await open(page);
            if (phone) { await page.locator('[data-mobile-nav="shelves"]').click(); await expect(page.locator('#app-sidebar')).toBeInViewport({ ratio: 0.9 }); }
            const btn = page.locator('#sidebar-manage-bookshelves'), sel = '#sidebar-manage-bookshelves';
            await page.mouse.move(W.width - 5, 5);
            const got = { ふだん: (await ratioIn(page, sel)).本文 };
            await btn.hover(); await page.waitForTimeout(250);
            got.触れた時 = (await ratioIn(page, sel)).本文;
            await btn.click();
            await expect(page.locator('#shelves-page')).toBeVisible();
            await expect(btn).toHaveClass(/is-active/);
            if (!phone) await page.mouse.move(W.width - 5, 5);
            await page.waitForTimeout(250);
            got.開いている時 = (await ratioIn(page, sel)).本文;   // スマホは列が隠れるので、字と地の色だけを読む
            note('比・字・地', got);
            for (const [k, v] of Object.entries(got)) if (v) expect.soft(v[0], k).toBeGreaterThanOrEqual(4.5);
        });

        // ===== ピン留めメモを書く面 =====
        async function openMemoFace(page, dark) {
            await open(page, { home: { widgets: [{ id: 'pinned-memo', span: 12, spanMobile: 'full', config: { memo: 'main' } }] }, files: { [`${PM}pinned-memo.json`]: memoFile(MD) } });
            if (dark) { await page.evaluate(() => localStorage.setItem('plugin-dark-theme:on', '1')); await reopen(page); await expect(page.locator('body')).toHaveClass(/plugin-dark/); }
            await expect(cardOf(page, 'pinned-memo').locator('.wp-pm-view')).toContainText('はじめに', { timeout: 20_000 });
            await cardOf(page, 'pinned-memo').locator('.widget-menu-btn').click();
            await page.locator('#widget-op-menu').getByRole('menuitem', { name: '編集' }).click();
            await expect(page.locator('#md-face .CodeMirror')).toContainText('まとまったコード');
        }
        const CM = '#md-face .CodeMirror';
        test('ピン留めメモを書く面・暗い配色: 地が暗く、字の比が地の上と選んだ範囲の上で4.5以上', async ({ page }) => {
            await openMemoFace(page, true);
            const bg = await page.locator(CM).evaluate((e) => getComputedStyle(e).backgroundColor);
            const plain = await ratioIn(page, CM);
            await page.locator(CM).evaluate((el) => { el.CodeMirror.focus(); el.CodeMirror.execCommand('selectAll'); });
            // スマホの Safari は部品の選んだ範囲の枠を作らず、ブラウザの選択 (::selection) の色で塗る
            const own = await page.evaluate((cm) => document.querySelector(cm).CodeMirror.getOption('inputStyle') === 'contenteditable', CM);
            if (!own) await expect(page.locator(`${CM}-selected`).first()).toBeAttached();
            const sel = await ratioIn(page, CM, own ? `${CM}-line > span::selection` : `${CM}-selected`);
            note('選んだ範囲の塗り方', own ? 'ブラウザの選択' : '部品の枠');
            note('地', bg); note('地の上で4.5未満', low(plain)); note('選んだ範囲の上で4.5未満', low(sel));
            expect.soft(bg).toBe('rgb(29, 32, 38)');
            expect.soft(low(plain)).toEqual([]);
            expect.soft(low(sel)).toEqual([]);
        });
        test('ピン留めメモを書く面・明るい配色: 地と字の色は前と同じ', async ({ page }) => {
            await openMemoFace(page, false);
            expect(await page.locator(CM).evaluate((e) => getComputedStyle(e).backgroundColor)).toBe('rgb(255, 255, 255)');
            expect(Object.fromEntries(Object.entries(await ratioIn(page, CM)).map(([k, v]) => [k, v[1]]))).toEqual(LIGHT_INK);
        });
    });
}
