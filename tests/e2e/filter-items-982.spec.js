// イシュー#982: 本棚のしぼり込みの項目を設定＞表示で出し入れする・新しい6つの項目 (読了・メモ・ハイライト・追加の仕方・本棚・購入日の期間)。
// 画面の経路 (ポップオーバーの押し・設定のチェック・「項目を選ぶ」・空の時の「絞り込みを解除」) を通して確かめる。
import { test, expect } from './helpers/test-base.js';
import { escapeOutOfSettings } from './helpers/settings.js';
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

// ハイライトのデータ (private/highlights.json と同じ形)。B1 だけハイライトが在る
const HL = { version: 1, importedAt: '2026-12-01T00:00:00Z', books: { B000000001: { items: [{ text: 'x' }] }, B000000002: { items: [] } } };

async function boot(page, { allManual = false, highlights = HL, keepDevice = false } = {}) {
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
    if (highlights !== undefined) {
        // 保存先 (private/highlights.json) を読む所だけを差し替える。判定・描画はアプリの経路のまま
        await page.evaluate((data) => { window.bookshelf.highlights.load = async () => data; }, highlights);
    }
    await page.evaluate(() => window.bookshelf.switchBookshelf('all'));
    await expect(page.locator('#bookshelf .book-item')).toHaveCount(5);
    return errors;
}

const books = (page) => page.locator('#bookshelf .book-item');
const sec = (page, id) => page.locator(`#filter-popover [data-filter-item="${id}"]`);
const seg = (page, id, v) => page.locator(`#filter-popover [data-filter-item="${id}"] .rseg[data-value="${v}"]`);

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
    await row.locator(`input[data-filter-item="${id}"]`).click();
    await escapeOutOfSettings(page);
    await expect(row).toBeHidden();
    // 設定が閉じ切る (背後の inert が外れる) まで待つ
    await expect.poll(() => page.evaluate(() => !document.getElementById('toggle-filter').closest('[inert]'))).toBe(true);
}

test('既定: 取り込みの本が在れば7項目、手動で追加の本だけなら Kindle区分・ハイライト・追加の仕方は出ない (評価は常に出す)', async ({ page }) => {
    const errors = await boot(page);
    await openFilter(page);
    await expect.poll(() => visibleItems(page)).toEqual(['kindle', 'read', 'memo', 'highlight', 'source', 'shelf', 'acquired']);
    await expect(page.locator('#rating-seg')).toBeVisible();
    await page.click('#filter-items-open');
    await expect(page.locator('#setting-filter-items input[data-filter-item]')).toHaveCount(7);
    expect(errors).toEqual([]);
});

test('既定: 手動で追加の本だけの蔵書', async ({ page }) => {
    await boot(page, { allManual: true });
    await openFilter(page);
    await expect.poll(() => visibleItems(page)).toEqual(['read', 'memo', 'shelf', 'acquired']);
    await expect(page.locator('#rating-seg')).toBeVisible();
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
    const pick = async (id, v, n) => { await seg(page, id, v).click(); await expect(books(page)).toHaveCount(n); };
    const reset = async (id) => { await page.click(`#filter-popover [data-filter-reset="${id}"]`); await expect(books(page)).toHaveCount(5); };
    // Kindle区分: 見本は全部「購入」
    await page.click('#kindle-seg [data-kindle="kuprime"]'); await expect(books(page)).toHaveCount(0);
    await page.click('#kindle-seg [data-kindle="purchase"]'); await expect(books(page)).toHaveCount(5);
    await page.click('#kindle-filter-reset'); await expect(page.locator('#kindle-seg .rseg.on')).toHaveCount(0);
    // 読了: B4 だけ未読 (評価なし・UNKNOWN)
    await pick('read', 'read', 4); await reset('read');
    await pick('read', 'unread', 1); await reset('read');
    // メモ: 短文 B2・長文 B3・OR で2冊・なし3冊
    await pick('memo', 'short', 1); await pick('memo', 'long', 2); await reset('memo');
    await pick('memo', 'none', 3); await reset('memo');
    // ハイライト: B1 だけ (B2 は items が空＝なし)
    await expect(seg(page, 'highlight', 'yes')).not.toHaveAttribute('aria-disabled', 'true');
    await pick('highlight', 'yes', 1); await reset('highlight');
    await pick('highlight', 'no', 4); await reset('highlight');
    // 追加の仕方: 手動で追加は B4
    await pick('source', 'manual', 1); await reset('source');
    await pick('source', 'kindle', 4); await reset('source');
    // 本棚: 手で作った本棚 (fixshelf=B1〜B3) に無い B4・B5
    await pick('shelf', 'none', 2); await reset('shelf');
    // 購入日の期間: B5 だけ 2024年6月・ほかの4冊は 2023年。始めと終わりの月は入る・片方だけでも効く
    const from = page.locator('#filter-from-acquired'), to = page.locator('#filter-to-acquired');
    await from.selectOption('2024-06'); await to.selectOption('2024-06'); await expect(books(page)).toHaveCount(1);
    await from.selectOption('2024-07'); await expect(books(page)).toHaveCount(1); // 逆の期間は入れ替えて読む＝2024年6〜7月 (B5 が入る)
    await expect(from).toHaveValue('2024-06'); await expect(to).toHaveValue('2024-07');
    await to.selectOption(''); await expect(books(page)).toHaveCount(1); // 始めだけ＝2024年6月から
    await from.selectOption(''); await to.selectOption('2024-05'); await expect(books(page)).toHaveCount(4); // 終わりだけ
    await expect(page.locator('#toggle-filter')).toHaveClass(/has-active-filter/);
    await reset('acquired');
    await expect(to).toHaveValue('');
    // すぐ選べる候補「去年」: 始めと終わりに去年の1月と12月が入り、もう1回押すと外れる
    const y = new Date().getFullYear() - 1;
    const lastYear = page.locator('#filter-popover [data-filter-item="acquired"] .rseg[data-preset="last-year"]');
    await lastYear.click();
    await expect(from).toHaveValue(`${y}-01`); await expect(to).toHaveValue(`${y}-12`);
    await expect(lastYear).toHaveClass(/\bon\b/);
    const expectLast = JSON.parse(makeData()[1]).books.filter(b => new Date(Number(b.acquiredTime)).getFullYear() === y).length;
    await expect(books(page)).toHaveCount(expectLast);
    await to.selectOption(`${y}-11`); await expect(lastYear).not.toHaveClass(/\bon\b/); // 手で変えると候補の印は消える
    await to.selectOption(`${y}-12`); await expect(lastYear).toHaveClass(/\bon\b/);
    await lastYear.click(); await expect(books(page)).toHaveCount(5);
    await expect(from).toHaveValue(''); await expect(to).toHaveValue('');
    expect(errors).toEqual([]);
});

test('項目どうしは AND・選んだまま設定で隠すと本が戻り印が消える', async ({ page }) => {
    await boot(page);
    await openFilter(page);
    await seg(page, 'read', 'read').click();
    await expect(books(page)).toHaveCount(4);
    await seg(page, 'shelf', 'none').click();
    await expect(books(page)).toHaveCount(1); // 読了 ∧ 本棚に入れていない = B5
    await page.click('#filter-popover [data-filter-reset="read"]');
    await page.click('#filter-popover [data-filter-reset="shelf"]');
    await seg(page, 'memo', 'short').click();
    await expect(books(page)).toHaveCount(1);
    await expect(page.locator('#toggle-filter')).toHaveClass(/has-active-filter/);
    await toggleInSettings(page, 'memo');
    await expect(books(page)).toHaveCount(5);
    await expect(page.locator('#toggle-filter')).not.toHaveClass(/has-active-filter/);
});

test('0冊の空の時の字と「絞り込みを解除」で全部外れる・本棚の切り替えで外れる', async ({ page }) => {
    await boot(page);
    await openFilter(page);
    await seg(page, 'source', 'manual').click();
    await page.locator('#filter-from-acquired').selectOption('2024-01');
    await expect(books(page)).toHaveCount(0); // 手動で追加 (B4・2023) ∧ 2024年1月から
    await page.keyboard.press('Escape');
    await expect(page.locator('#bookshelf .bse-title')).toContainText('条件に合う本がありません');
    await expect(page.locator('#bookshelf .bookshelf-empty')).toContainText('検索やしぼり込みを外すと表示されます。');
    await page.locator('#bookshelf .bookshelf-empty .btn', { hasText: '絞り込みを解除' }).click();
    await expect(books(page)).toHaveCount(5);
    await expect(page.locator('#toggle-filter')).not.toHaveClass(/has-active-filter/);
    await openFilter(page);
    await expect(page.locator('#filter-popover .rseg.on')).toHaveCount(0);
    await expect(page.locator('#filter-from-acquired')).toHaveValue('');
    // 本棚の切り替えで外れる。手で作った本棚では「本棚」の項目が出ない
    await seg(page, 'read', 'unread').click();
    await expect(books(page)).toHaveCount(1);
    await page.keyboard.press('Escape');
    await page.evaluate(() => window.bookshelf.switchBookshelf('fixshelf'));
    await expect(books(page)).toHaveCount(3);
    await openFilter(page);
    await expect(page.locator('#filter-popover .rseg.on')).toHaveCount(0);
    await expect(sec(page, 'shelf')).toBeHidden();
    await expect(sec(page, 'read')).toBeVisible();
});

test('ハイライトのデータが無い時は選べない (理由を1行出す・本は消えない)', async ({ page }) => {
    await boot(page, { highlights: null });
    await openFilter(page);
    await expect(seg(page, 'highlight', 'yes')).toHaveAttribute('aria-disabled', 'true');
    await expect(page.locator('#filter-popover [data-filter-reason="highlight"]')).toHaveText('取り込むと選べます');
    await seg(page, 'highlight', 'yes').click({ force: true });
    await expect(seg(page, 'highlight', 'yes')).not.toHaveClass(/\bon\b/);
    await expect(books(page)).toHaveCount(5);
    await expect(page.locator('#toggle-filter')).not.toHaveClass(/has-active-filter/);
});

test('入口「項目を選ぶ」でポップオーバーが閉じ、設定＞表示の行へ着く', async ({ page }) => {
    await boot(page);
    await openFilter(page);
    await page.click('#filter-items-open');
    await expect(page.locator('#filter-popover')).toBeHidden();
    await expect(page.locator('#setting-filter-items')).toBeInViewport();
    await expect(page.locator('#setting-filter-items input[data-filter-item="highlight"]')).toBeChecked();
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
    await seg(page, 'memo', 'short').click();
    await seg(page, 'memo', 'long').click();
    await expect(count('memo')).toHaveText('2');
    await expect(result).toHaveText('2 冊');
    await expect(resetAll).toBeVisible();
    // 評価の札も同じ形で出る
    await page.locator('#rating-seg .rseg[data-rating="0"]').click();
    await expect(count('rating')).toHaveText('1');
    // 購入日: 始めと終わりを選んでも札は 1
    await sec(page, 'acquired').locator('select[data-filter-range="from"]').selectOption('2024-06');
    await sec(page, 'acquired').locator('select[data-filter-range="to"]').selectOption('2024-07');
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
