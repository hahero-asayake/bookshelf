// イシュー#982: 本棚のしぼり込みの項目を設定＞表示で出し入れする・新しい6つの項目 (読了・メモ・ハイライト・追加の仕方・本棚・購入日の期間)。
// 画面の経路 (ポップオーバーの押し・設定のチェック・「項目を選ぶ」・空の時の「絞り込みを解除」) を通して確かめる。
import { test, expect } from './helpers/test-base.js';
import { escapeOutOfSettings, openSettingsByClick } from './helpers/settings.js';
import { bootWithPluginStore, loadedPluginIds } from './helpers/plugin-store.js';
import { SORTED_STANDARD_IDS as STANDARD_IDS } from './helpers/standard-plugins.js';
import { waitForAppLoaded } from './helpers/app-misc.js';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const here = dirname(fileURLToPath(import.meta.url));
const baseUserData = JSON.parse(readFileSync(join(here, '../fixtures/fixture-userdata.json'), 'utf-8'));
const baseLibrary = JSON.parse(readFileSync(join(here, '../fixtures/fixture-library.json'), 'utf-8'));

// 見本の5冊 (全部 2023年・全部 fixture) を項目の判定が分かれる形にする:
// B2 短文メモ / B3 長文メモ / B4 手動で追加・未読 / B5 2024年・どの手の本棚にも無い (B4 も無い)
function makeData({ allManual = false } = {}) {
    const lib = JSON.parse(JSON.stringify(baseLibrary));
    const ud = JSON.parse(JSON.stringify(baseUserData));
    for (const b of lib.books) {
        if (allManual || b.asin === 'B000000004') b.source = 'manual_add';
        if (b.asin === 'B000000005') b.acquiredTime = new Date(2024, 5, 1).getTime();
    }
    ud.notes.B000000003 = { ...(ud.notes.B000000003 || {}), hasDetailMemo: true };
    return [JSON.stringify(ud), JSON.stringify(lib)];
}

async function boot(page, { allManual = false, keepDevice = false } = {}) {
    const errors = [];
    page.on('pageerror', (err) => errors.push(String(err)));
    const [ud, lib] = makeData({ allManual });
    await page.addInitScript(([u, l, keep]) => {
        // 再読込の確かめでは、初めの1回だけ見本を入れる (端末の設定を残す)
        if (keep && localStorage.getItem('virtualBookshelf_library')) return;
        localStorage.setItem('virtualBookshelf_userData', u);
        localStorage.setItem('virtualBookshelf_library', l);
        localStorage.setItem('bookshelf_sync', JSON.stringify({ method: 'local' }));
    }, [ud, lib, keepDevice]);
    await page.goto('index.html');
    await page.waitForFunction(() => window.bookshelf && window.bookshelf.userData && (window.bookshelf.books || []).length > 0);
    await page.evaluate(() => window.bookshelf.switchBookshelf('all'));
    await expect(page.locator('#bookshelf .book-item')).toHaveCount(5);
    return errors;
}

const books = (page) => page.locator('#bookshelf .book-item');
const sec = (page, id) => page.locator(`#filter-popover [data-filter-item="${id}"]`);
const seg = (page, id, v) => page.locator(`#filter-popover [data-filter-item="${id}"] .rseg[data-value="${v}"]`);
// 項目は1行 (details)。閉じていたら行 (summary) を押して開く
async function openRow(page, id) {
    if (id === 'rating') return; // 評価は開かない1行 (いつも見えている・ハヘロ 07:05)
    const row = sec(page, id);
    if (!(await row.evaluate(d => d.open))) await row.locator(':scope > summary').click();
}
async function openSeg(page, id, v) { await openRow(page, id); return seg(page, id, v); }
// 購入日のカレンダー (cally <calendar-range>)。表示の月を寄せる (‹ › を何十回も押す代わり) → その日のボタンを押す
const rangeText = (page) => sec(page, 'acquired').locator('[data-filter-range-label]');
const RANGE_EMPTY = 'カレンダーで始めと終わりの日を押す';
async function calDay(page, ymd) {
    const s = sec(page, 'acquired');
    await openRow(page, 'acquired');
    await s.locator('calendar-range').evaluate((el, d) => { el.focusedDate = d; }, ymd);
    const [, m, d] = ymd.split('-').map(Number);
    await s.locator('calendar-month').getByRole('button', { name: `${m}月${d}日`, exact: true }).click();
}

async function openFilter(page) {
    if (await page.locator('#filter-popover').isHidden()) await page.click('#toggle-filter');
    await expect(page.locator('#filter-popover')).toBeVisible();
}
async function visibleItems(page) {
    return page.locator('#filter-popover .fp-section[data-filter-item]').evaluateAll(els => els.filter(e => !e.hidden).map(e => e.dataset.filterItem));
}
// 「項目を選ぶ」から設定＞表示の行へ着いて、項目のチェックを切り替える
async function toggleInSettings(page, id) {
    await openFilter(page);
    await page.click('#filter-items-open');
    const row = page.locator('#setting-filter-items');
    await expect(row).toBeVisible();
    // 行 (字とトグル) を押す。input は .toggle-switch の中で見えない
    await row.locator('label.fi-trow', { has: page.locator(`input[data-filter-item="${id}"]`) }).click();
    await escapeOutOfSettings(page);
    await expect(row).toBeHidden();
    // 設定が閉じ切る (背後の inert が外れる) まで待つ
    await expect.poll(() => page.evaluate(() => !document.getElementById('toggle-filter').closest('[inert]'))).toBe(true);
}

test('既定: 取り込みの本が在れば6項目 (ハイライトはプラグインが足す・保存先の無いここでは出ない)、手動で追加の本だけなら Kindle区分・追加の仕方は出ない (評価は常に出す)', async ({ page }) => {
    const errors = await boot(page);
    await openFilter(page);
    await expect.poll(() => visibleItems(page)).toEqual(['kindle', 'read', 'memo', 'source', 'shelf', 'acquired']);
    await expect(page.locator('#filter-popover [data-filter-row="rating"]')).toBeVisible();
    await page.click('#filter-items-open');
    await expect(page.locator('#setting-filter-items input[data-filter-item]')).toHaveCount(6);
    // 設定の行は1項目1行のトグル (素の checkbox を見せない)。字が左・トグルが右
    await expect(page.locator('#setting-filter-items label.fi-trow')).toHaveCount(6);
    await expect(page.locator('#setting-filter-items .checkbox-label')).toHaveCount(0);
    const tg = page.locator('#setting-filter-items label.fi-trow').first().locator('.toggle-switch-track');
    await expect(tg).toBeVisible();
    expect(errors).toEqual([]);
});

test('既定: 手動で追加の本だけの蔵書', async ({ page }) => {
    await boot(page, { allManual: true });
    await openFilter(page);
    await expect.poll(() => visibleItems(page)).toEqual(['read', 'memo', 'shelf', 'acquired']);
    await expect(page.locator('#filter-popover [data-filter-row="rating"]')).toBeVisible();
});

test('設定＞表示で出し入れ → ポップオーバーに出る/消える・再読込の後も端末に残る', async ({ page }) => {
    await boot(page, { keepDevice: true });
    await toggleInSettings(page, 'read');
    await openFilter(page);
    await expect(sec(page, 'read')).toBeHidden();
    await expect.poll(() => page.evaluate(() => JSON.stringify(window.bookshelf.userData.settings.filterItems))).toBe('{"read":false}');
    await page.reload();
    await waitForAppLoaded(page, { minBooks: 1 });
    await page.evaluate(() => window.bookshelf.switchBookshelf('all')); // 再読込はホームから始まる
    await openFilter(page);
    await expect(sec(page, 'read')).toBeHidden();
    await page.click('#filter-items-open');
    await expect(page.locator('#setting-filter-items input[data-filter-item="read"]')).not.toBeChecked();
    await escapeOutOfSettings(page);
    await expect.poll(() => page.evaluate(() => !document.getElementById('toggle-filter').closest('[inert]'))).toBe(true);
    await openFilter(page);
    await expect(sec(page, 'memo')).toBeVisible();
    await toggleInSettings(page, 'read');
    await openFilter(page);
    await expect(sec(page, 'read')).toBeVisible();
});

test('7項目がそれぞれ定義どおりに絞る (項目の中は OR)', async ({ page }) => {
    const errors = await boot(page);
    await openFilter(page);
    const pick = async (id, v, n) => { await (await openSeg(page, id, v)).click(); await expect(books(page)).toHaveCount(n); };
    const reset = async (id) => { await page.click(`#filter-popover [data-filter-reset="${id}"]`); await expect(books(page)).toHaveCount(5); };
    // Kindle区分: 見本は全部「購入」
    await openRow(page, 'kindle');
    await page.click('#kindle-seg [data-kindle="kuprime"]'); await expect(books(page)).toHaveCount(0);
    await page.click('#kindle-seg [data-kindle="purchase"]'); await expect(books(page)).toHaveCount(5);
    await page.click('#kindle-filter-reset'); await expect(page.locator('#kindle-seg .rseg.on')).toHaveCount(0);
    // 読了: B4 だけ未読 (評価なし・UNKNOWN)
    await pick('read', 'read', 4); await reset('read');
    await pick('read', 'unread', 1); await reset('read');
    // メモ: 短文 B2・長文 B3・OR で2冊・なし3冊
    await pick('memo', 'short', 1); await pick('memo', 'long', 2); await reset('memo');
    await pick('memo', 'none', 3); await reset('memo');
    // 追加の仕方: 手動で追加は B4
    await pick('source', 'manual', 1); await reset('source');
    await pick('source', 'kindle', 4); await reset('source');
    // 本棚: 手で作った本棚 (fixshelf=B1〜B3) に無い B4・B5
    await pick('shelf', 'none', 2); await reset('shelf');
    // 購入日の期間 (カレンダー): B5 だけ 2024年6月・ほかの4冊は 2023年。1回目に押した日から効き、2回目で終わりの日が決まる
    const label = rangeText(page);
    await expect(label).toHaveText(RANGE_EMPTY);
    await calDay(page, '2024-06-01');
    await expect(books(page)).toHaveCount(1); await expect(label).toHaveText('2024/6/1〜'); // 始めだけ＝その日から
    await calDay(page, '2024-06-30');
    await expect(books(page)).toHaveCount(1); await expect(label).toHaveText('2024/6/1〜2024/6/30');
    await calDay(page, '2024-07-31'); await calDay(page, '2024-06-01'); // 逆の順に押しても始めと終わりに並べる
    await expect(label).toHaveText('2024/6/1〜2024/7/31'); await expect(books(page)).toHaveCount(1);
    await calDay(page, '2023-01-01'); await calDay(page, '2023-12-31');
    await expect(books(page)).toHaveCount(4);
    await expect(page.locator('#toggle-filter')).toHaveClass(/has-active-filter/);
    await reset('acquired');
    await expect(label).toHaveText(RANGE_EMPTY); await expect(books(page)).toHaveCount(5);
    // すぐ選べる候補「去年」: 去年の1月1日〜12月31日が入り、もう1回押すと外れる
    const y = new Date().getFullYear() - 1;
    const lastYear = page.locator('#filter-popover [data-filter-item="acquired"] .rseg[data-preset="last-year"]');
    await openRow(page, 'acquired');
    await lastYear.click();
    await expect(label).toHaveText(`${y}/1/1〜${y}/12/31`);
    await expect(lastYear).toHaveClass(/\bon\b/);
    const expectLast = JSON.parse(makeData()[1]).books.filter(b => new Date(Number(b.acquiredTime)).getFullYear() === y).length;
    await expect(books(page)).toHaveCount(expectLast);
    await calDay(page, `${y}-01-01`); await calDay(page, `${y}-11-30`);
    await expect(lastYear).not.toHaveClass(/\bon\b/); // カレンダーで変えると候補の印は消える
    await lastYear.click(); await expect(lastYear).toHaveClass(/\bon\b/);
    await lastYear.click(); await expect(books(page)).toHaveCount(5);
    await expect(label).toHaveText(RANGE_EMPTY);
    expect(errors).toEqual([]);
});

// ハヘロ 07:05: 評価は開かない1行 (#982 の前の形)・候補はラジオ・カレンダーの見出しで年と月を選ぶ
test('評価は開かない1行・購入日の候補はラジオ・カレンダーの見出しの年と月で年をまたぐ期間を選べる', async ({ page }) => {
    const errors = await boot(page);
    await openFilter(page);
    // 評価: 開かずに見えていて、未評価と★1〜5の6つが1行 (同じ y) に並ぶ。行の字の左端はほかの行と同じ
    const cells = page.locator('#rating-seg .rseg');
    await expect(cells).toHaveCount(6);
    await expect(cells.first()).toBeVisible();
    const ys = await cells.evaluateAll(els => els.map(e => Math.round(e.getBoundingClientRect().y)));
    expect(new Set(ys).size).toBe(1);
    const xs = await page.locator('#filter-popover .fp-section-title').evaluateAll(els => els.filter(e => e.offsetParent).map(e => Math.round(e.getBoundingClientRect().x)));
    expect(new Set(xs).size).toBe(1);
    await page.click('#rating-seg [data-rating="5"]');
    await expect(page.locator('#toggle-filter')).toHaveClass(/has-active-filter/);
    await page.click('#rating-filter-reset');
    // 候補: ラジオ (1つだけ on・aria-checked)
    await openRow(page, 'acquired');
    const radios = page.locator('#filter-preset-acquired [role="radio"]');
    await expect(radios).toHaveCount(3);
    await radios.nth(1).click();
    await expect(page.locator('#filter-preset-acquired [aria-checked="true"]')).toHaveCount(1);
    await radios.nth(0).click();
    await expect(page.locator('#filter-preset-acquired [aria-checked="true"]')).toHaveCount(1);
    await expect(radios.nth(0)).toHaveAttribute('aria-checked', 'true');
    await radios.nth(0).click(); // 押し直すと外れる
    await expect(page.locator('#filter-preset-acquired [aria-checked="true"]')).toHaveCount(0);
    // 年をまたぐ期間: 見出しの年と月を選んで日を押す (‹ を何度も押さない)。2023/11/20〜2024/6/30 で B5 (2024年6月) と 2023年11月20日以降の本
    const s = sec(page, 'acquired');
    const yearSel = s.locator('calendar-select-year select');
    const monthSel = s.locator('calendar-select-month select');
    await expect(yearSel).toBeVisible();
    await yearSel.selectOption('2023'); await monthSel.selectOption('11');
    await s.locator('calendar-month').getByRole('button', { name: '11月20日', exact: true }).click();
    await yearSel.selectOption('2024'); await monthSel.selectOption('6');
    await s.locator('calendar-month').getByRole('button', { name: '6月30日', exact: true }).click();
    await expect(rangeText(page)).toHaveText('2023/11/20〜2024/6/30');
    const from = new Date(2023, 10, 20).getTime(), to = new Date(2024, 5, 30, 23, 59, 59, 999).getTime();
    const expectN = JSON.parse(makeData()[1]).books.filter(b => Number(b.acquiredTime) >= from && Number(b.acquiredTime) <= to).length;
    await expect(books(page)).toHaveCount(expectN);
    expect(expectN).toBeGreaterThan(0);
    expect(errors).toEqual([]);
});

test('項目どうしは AND・選んだまま設定で隠すと本が戻り印が消える', async ({ page }) => {
    await boot(page);
    await openFilter(page);
    await (await openSeg(page, 'read', 'read')).click();
    await expect(books(page)).toHaveCount(4);
    await (await openSeg(page, 'shelf', 'none')).click();
    await expect(books(page)).toHaveCount(1); // 読了 ∧ 本棚に入れていない = B5
    await page.click('#filter-popover [data-filter-reset="read"]');
    await page.click('#filter-popover [data-filter-reset="shelf"]');
    await (await openSeg(page, 'memo', 'short')).click();
    await expect(books(page)).toHaveCount(1);
    await expect(page.locator('#toggle-filter')).toHaveClass(/has-active-filter/);
    await toggleInSettings(page, 'memo');
    await expect(books(page)).toHaveCount(5);
    await expect(page.locator('#toggle-filter')).not.toHaveClass(/has-active-filter/);
});

test('0冊の空の時の字と「絞り込みを解除」で全部外れる・本棚の切り替えで外れる', async ({ page }) => {
    await boot(page);
    await openFilter(page);
    await (await openSeg(page, 'source', 'manual')).click();
    await calDay(page, '2024-01-01');
    await expect(books(page)).toHaveCount(0); // 手動で追加 (B4・2023) ∧ 2024年1月1日から
    await page.keyboard.press('Escape');
    await expect(page.locator('#bookshelf .bse-title')).toContainText('条件に合う本がありません');
    await expect(page.locator('#bookshelf .bookshelf-empty')).toContainText('検索やしぼり込みを外すと表示されます。');
    await page.locator('#bookshelf .bookshelf-empty .btn', { hasText: '絞り込みを解除' }).click();
    await expect(books(page)).toHaveCount(5);
    await expect(page.locator('#toggle-filter')).not.toHaveClass(/has-active-filter/);
    await openFilter(page);
    await expect(page.locator('#filter-popover .rseg.on')).toHaveCount(0);
    await expect(rangeText(page)).toHaveText(RANGE_EMPTY);
    // 本棚の切り替えで外れる。手で作った本棚では「本棚」の項目が出ない
    await (await openSeg(page, 'read', 'unread')).click();
    await expect(books(page)).toHaveCount(1);
    await page.keyboard.press('Escape');
    await page.evaluate(() => window.bookshelf.switchBookshelf('fixshelf'));
    await expect(books(page)).toHaveCount(3);
    await openFilter(page);
    await expect(page.locator('#filter-popover .rseg.on')).toHaveCount(0);
    await expect(sec(page, 'shelf')).toBeHidden();
    await expect(sec(page, 'read')).toBeVisible();
});

test('入口「項目を選ぶ」でポップオーバーが閉じ、設定＞表示の行へ着く', async ({ page }) => {
    await boot(page);
    await openFilter(page);
    await page.click('#filter-items-open');
    await expect(page.locator('#filter-popover')).toBeHidden();
    await expect(page.locator('#setting-filter-items')).toBeInViewport();
    await expect(page.locator('#setting-filter-items input[data-filter-item="read"]')).toBeChecked();
});

test('見出しの選んだ数・下端の帯の冊数と「すべて解除」(購入日は始めと終わりで1つ)', async ({ page }) => {
    const errors = await boot(page);
    await openFilter(page);
    const count = (id) => page.locator(`#filter-popover [data-filter-count="${id}"]`);
    const result = page.locator('#filter-result-count');
    const resetAll = page.locator('#filter-reset-all');
    await expect(result).toHaveText('5 冊');
    await expect(resetAll).toBeHidden();
    await expect(count('memo')).toBeHidden();
    // メモ: 短文あり＋長文あり → 札は 2・2冊
    await (await openSeg(page, 'memo', 'short')).click();
    await (await openSeg(page, 'memo', 'long')).click();
    await expect(count('memo')).toHaveText('2');
    await expect(result).toHaveText('2 冊');
    await expect(resetAll).toBeVisible();
    // 評価の札も同じ形で出る
    await openRow(page, 'rating');
    await page.locator('#rating-seg .rseg[data-rating="0"]').click();
    await expect(count('rating')).toHaveText('1');
    // 購入日: 始めと終わりを選んでも札は 1
    await calDay(page, '2024-06-01');
    await calDay(page, '2024-07-31');
    await expect(count('acquired')).toHaveText('1');
    // すべて解除 → 札も印も消え、全5冊に戻る (ポップオーバーは開いたまま)
    await resetAll.click();
    await expect(books(page)).toHaveCount(5);
    await expect(result).toHaveText('5 冊');
    for (const id of ['rating', 'memo', 'acquired']) await expect(count(id)).toBeHidden();
    await expect(resetAll).toBeHidden();
    await expect(page.locator('#toggle-filter')).not.toHaveClass(/has-active-filter/);
    await expect(page.locator('#filter-popover')).toBeVisible();
    expect(errors).toEqual([]);
});

// ハイライトの項目は標準機能「Kindle ハイライト表示」(highlights-builtin) が registerFilterItem で足す (加算スロット・ADR-041/042)。
// 保存先 (ハブの見立て) に標準機能を入れて起動し、切ると出ない・入れ直すと出る、を設定＞プラグインの経路で確かめる
test.describe('ハイライト (標準機能が足す項目)', () => {
    const HL_ID = 'highlights-builtin';
    const HL_DATA = { version: 1, importedAt: '2026-12-01T00:00:00Z', books: { B0PS000001: { items: [{ text: 'x' }] }, B0PS000002: { items: [] } } };
    async function bootStore(page, files = {}) {
        const errors = [];
        page.on('pageerror', (err) => errors.push(String(err)));
        await bootWithPluginStore(page, { files });
        await expect.poll(() => loadedPluginIds(page), { timeout: 30_000 }).toEqual([...STANDARD_IDS].sort());
        await waitForAppLoaded(page, { books: 5 });
        await page.evaluate(() => window.bookshelf.switchBookshelf('all'));
        await expect(books(page)).toHaveCount(5);
        return errors;
    }
    const plugCard = (page) => page.locator(`#plugin-list-section .plugin-card-v2[data-plugin-id="${HL_ID}"]`);

    test('出る・あり／なしで絞る。設定＞プラグインで切ると、ポップオーバーにも設定の行にも出ず、残っていた選びは効かない。入れ直すと出る', async ({ page }) => {
        const errors = await bootStore(page, { 'private/highlights.json': JSON.stringify(HL_DATA) });
        await openFilter(page);
        await expect.poll(() => visibleItems(page)).toContain('highlight');
        await expect(seg(page, 'highlight', 'yes')).not.toHaveAttribute('aria-disabled', 'true');
        await (await openSeg(page, 'highlight', 'no')).click();
        await expect(books(page)).toHaveCount(4);
        await (await openSeg(page, 'highlight', 'no')).click();
        await (await openSeg(page, 'highlight', 'yes')).click();
        await expect(books(page)).toHaveCount(1);
        await expect(page.locator('#toggle-filter')).toHaveClass(/has-active-filter/);
        await expect(page.locator('#setting-filter-items input[data-filter-item="highlight"]')).toHaveCount(1);
        // プラグインの項目も同じ行の形 (字とトグル)
        await expect(page.locator('#setting-filter-items label.fi-trow', { has: page.locator('input[data-filter-item="highlight"]') })).toContainText('ハイライト');
        // 切る
        await openSettingsByClick(page, 'plugins-section');
        await expect(plugCard(page).locator('.plugin-toggle-input')).toBeChecked();
        await plugCard(page).locator('.toggle-switch').click();
        await expect(plugCard(page).locator('.plugin-toggle-input')).not.toBeChecked();
        await expect.poll(() => loadedPluginIds(page)).not.toContain(HL_ID);
        await expect(page.locator('#setting-filter-items input[data-filter-item="highlight"]')).toHaveCount(0);
        await expect(page.locator('#setting-filter-items label.fi-trow', { hasText: 'ハイライト' })).toHaveCount(0);
        await expect(sec(page, 'highlight')).toHaveCount(0);
        await expect(books(page)).toHaveCount(5);
        await expect(page.locator('#toggle-filter')).not.toHaveClass(/has-active-filter/);
        // 入れ直す
        await plugCard(page).locator('.toggle-switch').click();
        await expect.poll(() => loadedPluginIds(page), { timeout: 30_000 }).toContain(HL_ID);
        await expect(page.locator('#setting-filter-items input[data-filter-item="highlight"]')).toHaveCount(1);
        await escapeOutOfSettings(page);
        await expect.poll(() => page.evaluate(() => !document.getElementById('toggle-filter').closest('[inert]'))).toBe(true);
        await openFilter(page);
        await expect(sec(page, 'highlight')).toBeVisible();
        await expect(seg(page, 'highlight', 'yes')).not.toHaveClass(/\bon\b/);
        expect(errors).toEqual([]);
    });

    test('ハイライトのデータが無い時は選べない (理由を見出しの右に出す・本は消えない)', async ({ page }) => {
        await bootStore(page);
        await openFilter(page);
        await expect(seg(page, 'highlight', 'yes')).toHaveAttribute('aria-disabled', 'true');
        await expect(page.locator('#filter-popover [data-filter-reason="highlight"]')).toHaveText('取り込むと選べます');
        await (await openSeg(page, 'highlight', 'yes')).click({ force: true });
        await expect(seg(page, 'highlight', 'yes')).not.toHaveClass(/\bon\b/);
        await expect(books(page)).toHaveCount(5);
        await expect(page.locator('#toggle-filter')).not.toHaveClass(/has-active-filter/);
    });
});
