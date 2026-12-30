// イシュー#911: ホームのウィジェットの設定を「…」→「設定」から変える (ハヘロの決裁 Q1=案A・Q2=案ア・Q3=案3)。
// 値は置いたウィジェットごとの config (保存先の private/main.json の home.widgets[i].config) に入る。保存ボタンは無い。
// 保存先 (ハブの模擬) に実物の widget-pack を置き、起動から通す (関数の直呼びで通さない)。
import { test, expect } from './helpers/test-base.js';
import { bootWithPluginStore, loadedPluginIds, samplePlugin } from './helpers/plugin-store.js';
import { waitForHubStartupForTest } from './helpers/gate-hub.js';

test.use({ locale: 'ja-JP', timezoneId: 'Asia/Tokyo' });

const BOOKS = Array.from({ length: 4 }, (_, i) => ({
    asin: `B0WS${String(i).padStart(6, '0')}`, title: `見本の本 ${i + 1}`, authors: '見本の著者',
    acquiredTime: 1700000000000 + i * 1000, readStatus: 'UNKNOWN', productImage: '', source: 'fixture', addedDate: 1700000000000,
}));
const SHELVES = [
    { internalId: 'psall001', slug: 'all', name: 'すべて', isSpecial: true },
    { internalId: 'novel001', slug: 'novel', name: '小説' },
    { internalId: 'biz00001', slug: 'biz', name: 'ビジネス' },
    { internalId: 'tech0001', slug: 'tech', name: '技術書' },
];
const GOAL = '年間読書目標';
const HL = '本棚ハイライト';

async function boot(page, { width = 1280, widgets, flag, shelves = SHELVES } = {}) {
    await page.clock.setFixedTime(new Date('2026-07-01T12:00:00+09:00'));
    await page.setViewportSize({ width, height: 900 });
    if (flag !== undefined) await page.addInitScript((f) => localStorage.setItem('bookshelf.flag.homeLayoutOps', f), flag);
    const files = {
        'private/main.json': JSON.stringify({ home: { widgets } }),
        'private/bookshelves.json': JSON.stringify({ bookshelves: shelves }),
    };
    for (const s of shelves) files[`private/bookshelves/${s.slug}.json`] = JSON.stringify({ books: s.isSpecial ? BOOKS.map(b => b.asin) : [BOOKS[0].asin] });
    const mock = await bootWithPluginStore(page, { books: BOOKS, plugins: { 'widget-pack': samplePlugin('widget-pack') }, files });
    await expect.poll(() => loadedPluginIds(page), { timeout: 30_000 }).toContain('widget-pack');
    await page.evaluate(() => { location.hash = '#'; });
    await expect(page.locator('#dashboard')).toBeVisible();
    // 起動の終わりまで待つ (イシュー#1061)。端末に蔵書が無い起動は、プラグインの読み込みの後にルーターを始めてホームの格子を
    // 作り直す (js/bookshelf.js の finishStartup → startRouter → hideLoading)。待たずに測ると、測る間にカードが DOM から外れる
    await waitForHubStartupForTest(page);
    const vw = page.viewportSize().width;
    if (vw <= 900 && await page.evaluate(() => document.body.classList.contains('drawer-open'))) {
        await page.mouse.click(vw - 8, 400);
        await expect(page.locator('body')).not.toHaveClass(/drawer-open/);
    }
    return mock;
}
const cards = (page, label) => page.locator('#dashboard-grid .dashboard-widget', { has: page.locator(`.widget-title:text-is("${label}")`) });
const savedWidgets = (store) => JSON.parse(store.get('private/main.json') || '{}')?.home?.widgets || [];
const dialog = (page) => page.getByRole('dialog', { name: /の設定/ });
// イシュー#926 Q3=案Y: カードの「…」は本棚の木の「…」と同じ浮くメニュー (body の直下)
const opMenu = (page) => page.locator('#widget-op-menu');

/** 「…」→「設定」で設定の面を開く (切り替えが入の形) */
async function openSettings(page, card) {
    await card.locator('.widget-menu-btn').click();
    await opMenu(page).getByRole('menuitem', { name: '設定' }).click();
    await expect(dialog(page)).toBeVisible();
}

for (const width of [1280, 390]) {
    test.describe(`幅 ${width}`, () => {
        test(`① 年間読書目標の冊数を「…」→「設定」で変え、再読込の後も残る (${width})`, async ({ page }) => {
            const { store } = await boot(page, { width, widgets: [{ id: 'year-goal', span: 6 }] });
            const card = cards(page, GOAL).first();
            await openSettings(page, card);
            await dialog(page).getByLabel('目標の冊数').fill('50');
            await dialog(page).getByLabel('目標の冊数').press('Tab');
            await expect(card.locator('.wp-unit')).toHaveText('/ 50冊');
            await expect.poll(() => savedWidgets(store)[0]?.config?.goal).toBe(50);
            await page.keyboard.press('Escape');
            await expect(dialog(page)).toBeHidden();
            await page.reload();
            await expect(cards(page, GOAL).first().locator('.wp-unit')).toHaveText('/ 50冊', { timeout: 30_000 });
        });

        test(`② 本棚ハイライトで本棚を2つ選ぶとその2つだけ出て、2つ置けば別々に選べる (${width})`, async ({ page }) => {
            const { store } = await boot(page, { width, widgets: [{ id: 'bookshelf-highlights', span: 12 }, { id: 'bookshelf-highlights', span: 12 }] });
            const first = cards(page, HL).nth(0);
            await expect(first.locator('.bookshelf-preview')).toHaveCount(4);
            await openSettings(page, first);
            await dialog(page).getByRole('checkbox', { name: '小説' }).check();
            await dialog(page).getByRole('checkbox', { name: '技術書' }).check();
            await page.keyboard.press('Escape');
            await expect(first.locator('.bookshelf-preview')).toHaveCount(2);
            await expect(first.locator('.bookshelf-preview')).toHaveText([/小説/, /技術書/]);
            await expect(cards(page, HL).nth(1).locator('.bookshelf-preview')).toHaveCount(4);
            await expect.poll(() => savedWidgets(store)[0]?.config?.shelves).toEqual(['novel001', 'tech0001']);
            await openSettings(page, cards(page, HL).nth(1));
            await dialog(page).getByRole('checkbox', { name: 'ビジネス' }).check();
            await page.keyboard.press('Escape');
            await expect(cards(page, HL).nth(1).locator('.bookshelf-preview')).toHaveCount(1);
            await page.reload();
            await expect(cards(page, HL).nth(0).locator('.bookshelf-preview')).toHaveCount(2, { timeout: 30_000 });
            await expect(cards(page, HL).nth(1).locator('.bookshelf-preview')).toHaveText([/ビジネス/]);
        });
    });
}

test('③ 見出しの「…」はいつも出て、文を変えられる', async ({ page }) => {
    const { store } = await boot(page, { widgets: [{ id: 'heading', span: 12, config: { text: '読書の記録' } }, { id: 'year-goal', span: 6 }] });
    const head = page.locator('#dashboard-grid .dashboard-widget.is-heading');
    await expect(head.locator('.widget-menu-btn')).toBeVisible();
    await openSettings(page, head);
    await dialog(page).getByLabel('見出しの文').fill('今年の本');
    await dialog(page).getByLabel('見出しの文').press('Tab');
    await expect(head).toContainText('今年の本');
    await expect.poll(() => savedWidgets(store)[0]?.config?.text).toBe('今年の本');
});

test('④ キーだけで開いて閉じ、Esc の後はフォーカスが「…」へ戻る', async ({ page }) => {
    await boot(page, { widgets: [{ id: 'year-goal', span: 6 }] });
    const card = cards(page, GOAL).first();
    await card.locator('.widget-menu-btn').focus();
    await page.keyboard.press('Enter');
    // メニューを開くとフォーカスは先頭の項目 (設定) へ
    await expect(opMenu(page).getByRole('menuitem', { name: '設定' })).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(dialog(page)).toBeVisible();
    await expect(opMenu(page)).toHaveCount(0);
    await expect(dialog(page).getByLabel('目標の冊数')).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(dialog(page)).toBeHidden();
    await expect(card.locator('.widget-menu-btn')).toBeFocused();
});

test('⑤ 切り替え homeLayoutOps=0 (前の編集モード) でも「設定」から開ける', async ({ page }) => {
    await boot(page, { flag: '0', widgets: [{ id: 'year-goal', span: 6 }] });
    await page.locator('#dashboard-edit-toggle').click();
    const card = cards(page, GOAL).first();
    await card.locator('.widget-actions').getByRole('button', { name: '設定' }).click();
    await expect(dialog(page)).toBeVisible();
    await expect(dialog(page).getByLabel('目標の冊数')).toBeVisible();
});

test('設定の宣言の無いウィジェットには「設定」が出ない', async ({ page }) => {
    await boot(page, { widgets: [{ id: 'counter-total', span: 3 }] });
    const card = page.locator('#dashboard-grid .dashboard-widget').first();
    await card.locator('.widget-menu-btn').click();
    await expect(opMenu(page).getByRole('menuitem', { name: '外す' })).toBeVisible();
    await expect(opMenu(page).getByRole('menuitem', { name: '設定' })).toHaveCount(0);
});

// 面の開閉 (本体の部品で・プラグインに依らない)。PC はカードの左端にそろえ、狭い幅は下から出る面
for (const width of [1280, 390]) {
    test(`面の開閉: キーで開き、Esc で閉じて「…」へ戻る・置き場がそろう (${width})`, async ({ page }) => {
        await boot(page, { width, widgets: [{ id: 'heading', span: 12, config: { text: '読書の記録' } }, { id: 'bookshelf-highlights', span: 12 }] });
        const card = cards(page, HL).first();
        await card.locator('.widget-menu-btn').focus();
        await page.keyboard.press('Enter');
        await opMenu(page).getByRole('menuitem', { name: '設定' }).focus();
        await page.keyboard.press('Enter');
        await expect(dialog(page)).toBeVisible();
        await expect(dialog(page)).toHaveAccessibleName('本棚ハイライトの設定');
        await expect(dialog(page).getByRole('checkbox', { name: 'すべて' })).toBeFocused(); // 木の順の先頭＝「すべての本」
        const box = await dialog(page).boundingBox();
        const cbox = await cards(page, HL).first().boundingBox();
        const vp = page.viewportSize();
        if (width > 900) {
            // 案A (#926・#931): いつもカードのすぐ下・左端をカードにそろえる (横・上には出さない)
            expect(box.y).toBeGreaterThanOrEqual(cbox.y + cbox.height);
            expect(Math.abs(box.x - cbox.x)).toBeLessThanOrEqual(1);
        } else {
            expect(Math.abs(box.y + box.height - vp.height)).toBeLessThanOrEqual(1);
            expect(box.x).toBeLessThanOrEqual(0.5);
            expect(Math.abs(box.width - vp.width)).toBeLessThanOrEqual(1);
        }
        await page.keyboard.press('Escape');
        await expect(dialog(page)).toBeHidden();
        await expect(cards(page, HL).first().locator('.widget-menu-btn')).toBeFocused();
        // 枠外を押しても閉じる
        await openSettings(page, cards(page, HL).first());
        await page.mouse.click(vp.width - 4, vp.height / 2 > 300 ? 300 : 10);
        await expect(dialog(page)).toBeHidden();
    });
}

// 戻る操作 (狭い幅・イシュー#911 step7): 設定の面と「ウィジェットを追加」の面は、狭い幅だけ履歴に段を積む。
// 戻るで面だけが閉じ、URL と下の画面 (ホーム) は残る。×で閉じた時は段も外れる (もう一度戻ると本当に前の画面へ)
const FACES = [
    { name: '設定の面', dlg: (page) => dialog(page), open: (page) => openSettings(page, cards(page, HL).first()), x: '.widget-settings-close' },
    {
        name: 'ウィジェットを追加の面',
        dlg: (page) => page.getByRole('dialog', { name: 'ウィジェットを追加' }),
        open: async (page) => {
            const card = cards(page, HL).first();
            await card.locator('.widget-menu-btn').click();
            await opMenu(page).locator('.widget-insert-btn').click();
            await expect(page.getByRole('dialog', { name: 'ウィジェットを追加' })).toBeVisible();
        },
        x: '.widget-picker-close',
    },
    {
        // イシュー#926 Q2=案ア: 見出し横の「…」から開いた「ウィジェットを追加」の面も同じ (メニューは開く前に閉じる)
        name: 'ウィジェットを追加の面 (見出し横の「…」から)',
        dlg: (page) => page.getByRole('dialog', { name: 'ウィジェットを追加' }),
        open: async (page) => {
            await page.locator('#dashboard-home-menu-btn').click();
            await page.locator('#dashboard-menu-add').click();
            await expect(page.locator('#dashboard-home-menu')).toHaveCount(0);
            await expect(page.getByRole('dialog', { name: 'ウィジェットを追加' })).toBeVisible();
        },
        x: '.widget-picker-close',
    },
];
/** アプリの中に1つ前の段を作る (本棚 → ホーム) */
async function shelfThenHome(page) {
    await page.evaluate(() => { location.hash = '#/bookshelf/novel'; });
    await expect.poll(() => page.evaluate(() => location.hash)).toBe('#/bookshelf/novel');
    await page.evaluate(() => { location.hash = '#'; });
    await expect(page.locator('#dashboard')).toBeVisible();
}
for (const f of FACES) {
    test(`戻る (390): ${f.name}は、1つ前の段がある時に戻ると面だけが閉じ、URL はホームのまま`, async ({ page }) => {
        await boot(page, { width: 390, widgets: [{ id: 'bookshelf-highlights', span: 12 }] });
        await shelfThenHome(page);
        const before = page.url();
        await f.open(page);
        await page.goBack();
        await expect(f.dlg(page)).toBeHidden();
        await expect(page.locator('#dashboard')).toBeVisible();
        expect(page.url()).toBe(before);
    });

    test(`戻る (390): ${f.name}を起動直後のホームで開いて戻ると、面だけが閉じてアプリを離れない`, async ({ page }) => {
        await boot(page, { width: 390, widgets: [{ id: 'bookshelf-highlights', span: 12 }] });
        const before = page.url();
        await f.open(page);
        await page.goBack();
        await expect(f.dlg(page)).toBeHidden();
        await expect(page.locator('#dashboard')).toBeVisible();
        expect(page.url()).toBe(before);
    });

    for (const how of ['×', 'Esc', '枠外']) {
        test(`戻る (390): ${f.name}を${how}で閉じた後に戻ると、本棚へ戻る (段が残らない)`, async ({ page }) => {
            await boot(page, { width: 390, widgets: [{ id: 'bookshelf-highlights', span: 12 }] });
            await shelfThenHome(page);
            await f.open(page);
            if (how === '×') await f.dlg(page).locator(f.x).click();
            else if (how === 'Esc') await page.keyboard.press('Escape');
            else await page.mouse.click(page.viewportSize().width - 4, 10);
            await expect(f.dlg(page)).toBeHidden();
            await expect(page.locator('#dashboard')).toBeVisible();
            await page.goBack();
            await expect.poll(() => page.evaluate(() => location.hash)).toBe('#/bookshelf/novel');
        });
    }
}

// イシュー#1112: PC でも同じ。段を積まないと、起動直後のホームで戻った時にアプリの外へ出る
for (const f of FACES) {
    test(`戻る (1280): ${f.name}を起動直後のホームで開いて戻ると、面だけが閉じてアプリを離れない`, async ({ page }) => {
        await boot(page, { width: 1280, widgets: [{ id: 'bookshelf-highlights', span: 12 }] });
        const before = page.url();
        await f.open(page);
        await page.goBack();
        await expect(f.dlg(page)).toBeHidden();
        expect(page.url()).toBe(before);
        await expect(page.locator('#dashboard')).toBeVisible();
    });
}

test('戻る (1280): 設定の面は PC 幅でも段を1つ積み、Esc で閉じると段も外れる (イシュー#1112)', async ({ page }) => {
    await boot(page, { width: 1280, widgets: [{ id: 'bookshelf-highlights', span: 12 }] });
    const len = await page.evaluate(() => history.length);
    await openSettings(page, cards(page, HL).first());
    expect(await page.evaluate(() => history.length)).toBe(len + 1);
    await page.keyboard.press('Escape');
    await expect(dialog(page)).toBeHidden();
    await expect.poll(() => page.evaluate(() => (history.state?.nav?.faces || []).length)).toBe(0);
});

test('面の開閉: 前の編集モード (homeLayoutOps=0) の「設定」から開き、Esc で面だけ閉じる', async ({ page }) => {
    await boot(page, { flag: '0', widgets: [{ id: 'heading', span: 12, config: { text: '読書の記録' } }] });
    await page.locator('#dashboard-edit-toggle').click();
    const head = page.locator('#dashboard-grid .dashboard-widget.is-heading');
    await head.locator('.widget-actions').getByRole('button', { name: '設定' }).click();
    await expect(dialog(page)).toBeVisible();
    await expect(dialog(page).getByLabel('見出しの文')).toHaveValue('読書の記録');
    await page.keyboard.press('Escape');
    await expect(dialog(page)).toBeHidden();
    // 面の Esc は編集モードを終えない (下の層に届かせない)
    await expect(page.locator('#dashboard-grid')).toHaveClass(/is-edit-mode/);
});

// イシュー#926 (ハヘロの選択 Q1=案A・Q3=案Y): 面の見た目を他の面とそろえ、カードの「…」は浮くメニューにする。
// 揃いは同じ実行の中の相手と比べる (字の高さに依る絶対値は持たない・#748/#890)
for (const width of [1280, 390]) {
    test(`#926 面の中の左端がそろい、チェックは共通の形 (.checkbox-label)・2行に折れても行は重ならない (${width})`, async ({ page }) => {
        await boot(page, { width, widgets: [{ id: 'year-goal', span: 6 }, { id: 'bookshelf-highlights', span: 12 }] });
        await openSettings(page, cards(page, GOAL).first());
        const goal = await dialog(page).evaluate((p) => {
            const x = (s) => p.querySelector(s).getBoundingClientRect().x;
            const inp = p.querySelector('.wst-input').getBoundingClientRect(); const unit = p.querySelector('.wst-unit').getBoundingClientRect();
            return { title: x('.wst-title'), label: x('.wst-label'), input: inp.x, unitGap: unit.x - inp.right };
        });
        expect(Math.abs(goal.label - goal.title)).toBeLessThanOrEqual(0.5);
        expect(Math.abs(goal.input - goal.title)).toBeLessThanOrEqual(0.5);
        expect(goal.unitGap).toBeGreaterThanOrEqual(0); // 単位「冊」は欄のすぐ右 (欄の外の端へ離れない)
        expect(goal.unitGap).toBeLessThanOrEqual(12);
        await page.keyboard.press('Escape');
        await expect(dialog(page)).toBeHidden();
        // 本棚の名前を長くして2行に折る
        await page.evaluate(() => { const bs = window.bookshelf.userData.bookshelves.find(b => b.internalId === 'biz00001'); bs.name = 'ビジネスと経営と会計と数字の読み方とマーケティングの本をまとめた本棚'; });
        await openSettings(page, cards(page, HL).first());
        const r = await dialog(page).evaluate((p) => {
            const rows = [...p.querySelectorAll('.wst-check')];
            const R = (e) => e.getBoundingClientRect();
            return {
                allCommon: rows.every(l => l.classList.contains('checkbox-label')),
                boxSize: [R(rows[0].querySelector('input')).width, R(rows[0].querySelector('input')).height],
                commonSize: (() => { const l = document.createElement('label'); l.className = 'checkbox-label'; l.innerHTML = '<input type="checkbox">'; document.body.appendChild(l); const b = l.querySelector('input').getBoundingClientRect(); l.remove(); return [b.width, b.height]; })(),
                overlap: rows.some((e, i) => i > 0 && R(e).top < R(rows[i - 1]).bottom - 0.5),
                minH: Math.min(...rows.map(e => R(e).height)),
                checkX: rows.map(e => R(e.querySelector('input')).x),
            };
        });
        expect(r.allCommon).toBe(true);
        expect(r.boxSize).toEqual(r.commonSize); // 設定画面のチェックと同じ大きさ
        expect(r.overlap).toBe(false);
        expect(r.minH).toBeGreaterThanOrEqual(44);
        expect(Math.max(...r.checkX) - Math.min(...r.checkX)).toBeLessThanOrEqual(0.5);
    });
}

test('#926 案A (1280): 面はカードの中身を隠さず、開いている間はカードに印が付く', async ({ page }) => {
    await boot(page, { widgets: [{ id: 'year-goal', span: 6 }, { id: 'year-goal', span: 6 }, { id: 'bookshelf-highlights', span: 12 }] });
    for (const label of [GOAL, HL]) {
        const card = cards(page, label).first();
        await openSettings(page, card);
        await expect(card).toHaveClass(/is-settings-open/);
        const ov = await page.evaluate((uid) => {
            const p = document.querySelector('.widget-settings-panel').getBoundingClientRect();
            const b = document.querySelector(`#dashboard-grid .dashboard-widget[data-widget-id="${CSS.escape(uid)}"] .widget-body`).getBoundingClientRect();
            const w = Math.min(p.right, b.right) - Math.max(p.left, b.left); const h = Math.min(p.bottom, b.bottom) - Math.max(p.top, b.top);
            return { overlap: w > 0 && h > 0 ? w * h : 0, inside: p.left >= 0 && p.right <= innerWidth && p.top >= 0 && p.bottom <= innerHeight };
        }, await card.getAttribute('data-widget-id'));
        expect(ov.overlap).toBe(0);
        expect(ov.inside).toBe(true);
        await page.keyboard.press('Escape');
        await expect(dialog(page)).toBeHidden();
        await expect(card).not.toHaveClass(/is-settings-open/);
    }
});

for (const width of [1280, 390]) {
    test(`#926 案Y: カードの「…」は浮くメニュー・カードの高さは変わらない・枠外と Esc で閉じる (${width})`, async ({ page }) => {
        await boot(page, { width, widgets: [{ id: 'year-goal', span: 6 }, { id: 'counter-total', span: 3 }] });
        const card = cards(page, GOAL).first();
        const h0 = (await card.boundingBox()).height;
        await card.locator('.widget-menu-btn').click();
        await expect(opMenu(page)).toBeVisible();
        await expect(card.locator('.widget-menu-btn')).toHaveAttribute('aria-expanded', 'true');
        expect((await card.boundingBox()).height).toBe(h0);
        // 本棚の木の「…」と同じ定義 (.tree-node-menu)・右端は「…」の近く・画面の内
        await expect(opMenu(page)).toHaveClass(/tree-node-menu/);
        const m = await opMenu(page).boundingBox(); const vp = page.viewportSize();
        expect(m.x).toBeGreaterThanOrEqual(0); expect(m.x + m.width).toBeLessThanOrEqual(vp.width);
        await expect(opMenu(page).getByRole('menuitem')).toHaveText(['設定', '後ろに追加', '外す']);
        if (width <= 900) for (const b of await opMenu(page).getByRole('menuitem').all()) expect((await b.boundingBox()).height).toBeGreaterThanOrEqual(44);
        await page.keyboard.press('Escape');
        await expect(opMenu(page)).toHaveCount(0);
        await expect(card.locator('.widget-menu-btn')).toBeFocused();
        await expect(card.locator('.widget-menu-btn')).toHaveAttribute('aria-expanded', 'false');
        // 枠外を押すと閉じる・同じ「…」をもう一度押すと閉じる
        await card.locator('.widget-menu-btn').click();
        await expect(opMenu(page)).toBeVisible();
        await page.mouse.click(4, vp.height - 4);
        await expect(opMenu(page)).toHaveCount(0);
        await card.locator('.widget-menu-btn').click();
        await expect(opMenu(page)).toBeVisible();
        await card.locator('.widget-menu-btn').click();
        await expect(opMenu(page)).toHaveCount(0);
    });
}

// イシュー#931: PC の設定の面の置き場は1つの決まり＝いつもカードのすぐ下。左右はホームの動く箱 (#view-main) の内側
// (右の詳細の欄・左ナビへ出ない)。下に入らない時はホームを動かし、末尾のカードは開いている間だけ余白を足す。
// px は絶対値でなく、同じ実行のカード・欄・箱の矩形と比べる (#748)
const SHELVES30 = [SHELVES[0], ...Array.from({ length: 29 }, (_, i) => ({ internalId: `sh${String(i).padStart(6, '0')}`, slug: `s${i}`, name: `本棚 ${i + 1}` }))];
const W931 = [{ id: 'heading', span: 12, config: { text: '読書の記録' } }, { id: 'year-goal', span: 6 }, { id: 'year-goal', span: 6 }, { id: 'bookshelf-highlights', span: 12 }];
/** 面・カード・箱・詳細の欄・左ナビの矩形と、面との重なり (幅×高さ) */
const placement = (page, uid) => page.evaluate((uid) => {
    const R = (e) => { if (!e) return null; const r = e.getBoundingClientRect(); return { x: r.left, y: r.top, r: r.right, b: r.bottom, w: r.width, h: r.height }; };
    const ov = (a, b) => { // 重なる所の幅×高さ。どちらかが 0 なら重なっていない＝[0, 0]
        if (!a || !b) return [0, 0];
        const w = Math.min(a.r, b.r) - Math.max(a.x, b.x), h = Math.min(a.b, b.b) - Math.max(a.y, b.y);
        return w > 0 && h > 0 ? [w, h] : [0, 0];
    };
    const card = document.querySelector(`#dashboard-grid .dashboard-widget[data-widget-id="${CSS.escape(uid)}"]`);
    const p = R(document.querySelector('.widget-settings-panel')); const c = R(card);
    const detail = document.querySelector('#app-detail'); const dr = R(detail);
    const d = dr && dr.w > 0 && getComputedStyle(detail).visibility !== 'hidden' ? dr : null;
    return { p, c, vm: R(document.querySelector('#view-main')), vh: innerHeight,
        ovDetail: ov(p, d), ovNav: ov(p, R(document.querySelector('#app-sidebar'))), ovCard: ov(p, c), spacers: document.querySelectorAll('.widget-settings-spacer').length, spacerH: document.querySelector('.widget-settings-spacer')?.getBoundingClientRect().height || 0 };
}, uid);
function expectBelow(g) {
    expect(g.p.y).toBeGreaterThanOrEqual(g.c.b - 0.5);                 // 面の上端 ≧ カードの下端
    expect(g.ovDetail).toEqual([0, 0]);                                 // 右の詳細の欄と重ならない
    expect(g.ovNav).toEqual([0, 0]);                                    // 左ナビと重ならない
    expect(g.ovCard).toEqual([0, 0]);                                   // 自分のカードと重ならない
    expect(g.p.x).toBeGreaterThanOrEqual(g.vm.x);                       // ホームの箱の内
    expect(g.p.r).toBeLessThanOrEqual(g.vm.r);
    expect(g.p.y).toBeGreaterThanOrEqual(0);                            // 画面の内
    expect(g.p.b).toBeLessThanOrEqual(g.vh);
}
async function open931(page, card) {
    await openSettings(page, card);
    await page.waitForTimeout(100); // 置き直しは次のフレーム
    return placement(page, await card.getAttribute('data-widget-id'));
}
const scrollCardBottomToEdge = (page, card) => card.evaluate((c) => {
    const vm = document.querySelector('#view-main'); const cr = c.getBoundingClientRect(); const vr = vm.getBoundingClientRect();
    vm.scrollTop = Math.max(0, cr.bottom - vr.top + vm.scrollTop - vm.clientHeight);
});

test('#931 (a)(b)(g) 全幅の本棚ハイライト (ホームの末尾) の下端が画面の下端: 面はカードのすぐ下に出て詳細の欄に重ならず、閉じると余白が消える (1280)', async ({ page }) => {
    await boot(page, { widgets: W931 });
    const card = cards(page, HL).first();
    await scrollCardBottomToEdge(page, card);
    const g = await open931(page, card);
    expectBelow(g);
    expect(Math.abs(g.p.x - g.c.x)).toBeLessThanOrEqual(1);
    expect(g.spacers).toBe(1); // 末尾のカード＝余白を足して空きを作った
    expect(g.spacerH).toBeGreaterThan(0);
    await page.keyboard.press('Escape');
    await expect(dialog(page)).toBeHidden();
    await expect(page.locator('.widget-settings-spacer')).toHaveCount(0);
    await expect(card.locator('.widget-menu-btn')).toBeFocused();
});

test('#931 (c) 本棚30個の高いカード: 面はカードの下端に出て、詳細の欄・カードに重ならない (1280)', async ({ page }) => {
    await boot(page, { widgets: W931, shelves: SHELVES30 });
    const card = cards(page, HL).first();
    const g = await open931(page, card);
    expectBelow(g);
    expect(Math.abs(g.p.x - g.c.x)).toBeLessThanOrEqual(1);
});

for (const width of [901, 1024, 1280]) {
    test(`#931 (d) 右の列の年間読書目標: 面は下に出て、カードより広い時は箱の内へ寄せる＝詳細の欄に重ならない (${width})`, async ({ page }) => {
        await boot(page, { width, widgets: W931 });
        const card = cards(page, GOAL).nth(1);
        const g = await open931(page, card);
        expectBelow(g);
        if (g.p.x !== g.c.x) expect(g.p.r).toBeLessThanOrEqual(g.vm.r - 8 + 0.5); // 寄せた時は箱の内側 8px
    });
}

test('#931 (e) 右の詳細の欄を閉じた時も、本棚ハイライトの面はカードの下で中身に重ならない (1280)', async ({ page }) => {
    await boot(page, { widgets: W931 });
    await page.locator('#detail-toggle-btn').click(); // 右の欄の「閉じる」を押す経路
    await expect(page.locator('body')).toHaveClass(/right-collapsed/);
    const card = cards(page, HL).first();
    await scrollCardBottomToEdge(page, card);
    const g = await open931(page, card);
    expectBelow(g);
});

test('#931 (f) 設定を変えてカードの高さが変わると、面は新しい下端のすぐ下へ置き直す (1280)', async ({ page }) => {
    await boot(page, { widgets: W931 });
    const card = cards(page, HL).first();
    const g0 = await open931(page, card);
    await dialog(page).getByRole('checkbox', { name: '小説' }).check();
    await expect(card.locator('.bookshelf-preview')).toHaveCount(1);
    await expect.poll(async () => { const g = await placement(page, await card.getAttribute('data-widget-id')); return Math.round(g.p.y - g.c.b); }).toBe(8);
    const g1 = await placement(page, await card.getAttribute('data-widget-id'));
    expect(g1.c.h).toBeLessThan(g0.c.h);
    expectBelow(g1);
});
