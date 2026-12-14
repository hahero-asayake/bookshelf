// イシュー#911: ホームのウィジェットの設定を「…」→「設定」から変える (ハヘロの決裁 Q1=案A・Q2=案ア・Q3=案3)。
// 値は置いたウィジェットごとの config (保存先の private/main.json の home.widgets[i].config) に入る。保存ボタンは無い。
// 保存先 (ハブの模擬) に実物の widget-pack を置き、起動から通す (関数の直呼びで通さない)。
import { test, expect } from './helpers/test-base.js';
import { bootWithPluginStore, loadedPluginIds, samplePlugin } from './helpers/plugin-store.js';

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

async function boot(page, { width = 1280, widgets, flag } = {}) {
    await page.clock.setFixedTime(new Date('2026-07-01T12:00:00+09:00'));
    await page.setViewportSize({ width, height: 900 });
    if (flag !== undefined) await page.addInitScript((f) => localStorage.setItem('bookshelf.flag.homeLayoutOps', f), flag);
    const files = {
        'private/main.json': JSON.stringify({ home: { widgets } }),
        'private/bookshelves.json': JSON.stringify({ bookshelves: SHELVES }),
    };
    for (const s of SHELVES) files[`private/bookshelves/${s.slug}.json`] = JSON.stringify({ books: s.isSpecial ? BOOKS.map(b => b.asin) : [BOOKS[0].asin] });
    const mock = await bootWithPluginStore(page, { books: BOOKS, plugins: { 'widget-pack': samplePlugin('widget-pack') }, files });
    await expect.poll(() => loadedPluginIds(page), { timeout: 30_000 }).toContain('widget-pack');
    await page.evaluate(() => { location.hash = '#'; });
    await expect(page.locator('#dashboard')).toBeVisible();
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

/** 「…」→「設定」で設定の面を開く (切り替えが入の形) */
async function openSettings(page, card) {
    await card.locator('.widget-menu-btn').click();
    await card.locator('.widget-actions').getByRole('button', { name: '設定' }).click();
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
    await card.locator('.widget-actions').getByRole('button', { name: '設定' }).focus();
    await page.keyboard.press('Enter');
    await expect(dialog(page)).toBeVisible();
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
    await expect(card.locator('.widget-actions').getByRole('button', { name: '外す' })).toBeVisible();
    await expect(card.locator('.widget-actions').getByRole('button', { name: '設定' })).toHaveCount(0);
});

// 面の開閉 (本体の部品で・プラグインに依らない)。PC はカードの左端にそろえ、狭い幅は下から出る面
for (const width of [1280, 390]) {
    test(`面の開閉: キーで開き、Esc で閉じて「…」へ戻る・置き場がそろう (${width})`, async ({ page }) => {
        await boot(page, { width, widgets: [{ id: 'heading', span: 12, config: { text: '読書の記録' } }, { id: 'bookshelf-highlights', span: 12 }] });
        const card = cards(page, HL).first();
        await card.locator('.widget-menu-btn').focus();
        await page.keyboard.press('Enter');
        await card.locator('.widget-actions').getByRole('button', { name: '設定' }).focus();
        await page.keyboard.press('Enter');
        await expect(dialog(page)).toBeVisible();
        await expect(dialog(page)).toHaveAccessibleName('本棚ハイライトの設定');
        await expect(dialog(page).getByRole('checkbox', { name: 'すべて' })).toBeFocused(); // 木の順の先頭＝「すべての本」
        const box = await dialog(page).boundingBox();
        const cbox = await cards(page, HL).first().boundingBox();
        const vp = page.viewportSize();
        if (width > 900) {
            expect(Math.abs(box.x - cbox.x)).toBeLessThanOrEqual(1);
            expect(box.y).toBeGreaterThan(cbox.y);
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
            await card.locator('.widget-insert-btn').click();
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

test('戻る (1280): PC 幅は段を積まない (今のまま)', async ({ page }) => {
    await boot(page, { width: 1280, widgets: [{ id: 'bookshelf-highlights', span: 12 }] });
    const len = await page.evaluate(() => history.length);
    await openSettings(page, cards(page, HL).first());
    expect(await page.evaluate(() => history.length)).toBe(len);
    await page.keyboard.press('Escape');
    await expect(dialog(page)).toBeHidden();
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
