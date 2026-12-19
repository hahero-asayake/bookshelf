// イシュー#943: プラグインの専用ページ (#/plugins・面 plugins-page・親は設定の一覧)。
// 経路を通す形で確かめる (行を押す・URL を直に開く・再読み込み・ESC・←・戻る・⌘K)。
// 公式の物の id と数は helpers/standard-plugins.js から読む (spec に直書きしない＝公式は増えうる)。
import { createHash } from 'node:crypto';
import { test, expect } from './helpers/test-base.js';
import { openSettingsByClick } from './helpers/settings.js';
import { bootWithPluginStore, samplePlugin } from './helpers/plugin-store.js';
import { waitForHubStartupForTest } from './helpers/gate-hub.js';
import { waitForAppLoaded } from './helpers/app-misc.js';
import { expectFocusIn } from './helpers/keys.js';
import { STANDARD_IDS } from './helpers/standard-plugins.js';

const sha = (t) => 'sha256:' + createHash('sha256').update(t, 'utf8').digest('hex');
const seedOf = (m, i) => JSON.stringify({ version: '0.2.0', files: { 'manifest.json': sha(m), 'index.js': sha(i) } }, null, 2);

// 説明の長いプラグイン (畳んだ説明を開いた時に崩れないか)。csv-export は説明が空
const LONG_DESC = '年の目標を立てて、読み終えた冊数を数えます。'.repeat(8) + 'とても長い英字の続きAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA';

// 保存先の模擬: 公式の物を全部置き、末尾の1つだけ中身を古くする (＝更新が1件)。own=true で自分で入れた物を2つ足す
function storeFiles({ own, update = true }) {
    const files = {};
    STANDARD_IDS.forEach((id, k) => {
        const d = samplePlugin(id);
        const idx = (update && k === STANDARD_IDS.length - 1) ? d['index.js'] + '\n// old\n' : d['index.js'];
        files[`plugins/${id}/manifest.json`] = d['manifest.json'];
        files[`plugins/${id}/index.js`] = idx;
        files[`plugins/${id}/.seed`] = seedOf(d['manifest.json'], idx);
    });
    if (own) {
        files['plugins/reading-goal/manifest.json'] = JSON.stringify({ id: 'reading-goal', name: '読書目標', version: '0.1.0', description: LONG_DESC });
        files['plugins/reading-goal/index.js'] = 'export function activate() {}\n';
        files['plugins/csv-export/manifest.json'] = JSON.stringify({ id: 'csv-export', name: 'CSV エクスポート', version: '0.1.0' });
        files['plugins/csv-export/index.js'] = 'export function activate() {}\n';
    }
    return files;
}

async function boot(page, { width = 390, own = true, update = true } = {}) {
    await page.setViewportSize({ width, height: 844 });
    const errors = [];
    page.on('pageerror', (e) => errors.push(String(e)));
    await bootWithPluginStore(page, { files: storeFiles({ own, update }) });
    await waitForAppLoaded(page);
    await waitForHubStartupForTest(page);
    await expect.poll(() => page.evaluate(() => Array.isArray(window.bookshelf?.pluginLoader?.standardUpdates)), { timeout: 20_000 }).toBe(true);
    return errors;
}

const row = (page) => page.locator('#settings-master .settings-cat[data-cat="plugins-section"]');

async function openPageFromRow(page) {
    await openSettingsByClick(page);
    // openSettingsByClick は一覧で止まる (targetId 無し)。行を押してページへ
    if (!(await page.locator('#plugins-page.show').count())) await row(page).click();
    await expect(page.locator('#plugins-page')).toHaveClass(/show/, { timeout: 15_000 });
    await expect(page.locator('[data-plugin-group="official"] .plugin-card-v2').first()).toBeVisible({ timeout: 15_000 });
}

// ページの本文の下端からはみ出した量 (＝そこまで送る量 px)
async function sendTo(page, sel) {
    return page.evaluate((s) => {
        const body = document.getElementById('plugins-page-body');
        const el = document.querySelector(s);
        if (!body || !el) return null;
        return Math.max(0, Math.round(el.getBoundingClientRect().bottom - body.getBoundingClientRect().bottom));
    }, sel);
}

for (const width of [390, 1280]) {
    test(`設定の行から開き、ESC・← で設定の一覧に戻る (${width})`, async ({ page }) => {
        const errors = await boot(page, { width });
        await openPageFromRow(page);
        await expect.poll(() => page.evaluate(() => location.hash)).toBe('#/plugins');
        await expectFocusIn(page, '#plugins-page');
        // ESC: ページだけ閉じて設定の一覧
        await page.keyboard.press('Escape');
        await expect(page.locator('#plugins-page')).not.toHaveClass(/show/);
        await expect(page.locator('#settings-modal')).toHaveClass(/show/);
        await expect.poll(() => page.evaluate(() => location.hash)).toBe('#/settings');
        // ←: 同じく設定の一覧
        await row(page).click();
        await expect(page.locator('#plugins-page')).toHaveClass(/show/);
        await page.locator('#plugins-page-back').click();
        await expect(page.locator('#plugins-page')).not.toHaveClass(/show/);
        await expect(page.locator('#settings-modal')).toHaveClass(/show/);
        await expect.poll(() => page.evaluate(() => location.hash)).toBe('#/settings');
        expect(errors).toEqual([]);
    });

    test(`#/plugins を直に開く・再読み込みで同じ画面・戻るで設定の一覧 (${width})`, async ({ page }) => {
        await page.setViewportSize({ width, height: 844 });
        const errors = [];
        page.on('pageerror', (e) => errors.push(String(e)));
        await page.goto('index.html#/plugins');
        await waitForAppLoaded(page);
        await expect(page.locator('#plugins-page')).toHaveClass(/show/, { timeout: 15_000 });
        await expect(page.locator('#settings-modal')).toHaveClass(/show/);
        await page.reload();
        await waitForAppLoaded(page);
        await expect(page.locator('#plugins-page')).toHaveClass(/show/, { timeout: 15_000 });
        expect(await page.evaluate(() => location.hash)).toBe('#/plugins');
        // 戻る (スマホの戻る＝履歴): 行から開き直して1段戻ると設定の一覧
        await page.locator('#plugins-page-back').click();
        await expect(page.locator('#plugins-page')).not.toHaveClass(/show/);
        await row(page).click();
        await expect(page.locator('#plugins-page')).toHaveClass(/show/);
        await page.goBack();
        await expect(page.locator('#plugins-page')).not.toHaveClass(/show/);
        await expect(page.locator('#settings-modal')).toHaveClass(/show/);
        expect(errors).toEqual([]);
    });

    test(`更新が1件の時、ページの見出しの横と設定の行に出る (${width})`, async ({ page }) => {
        const errors = await boot(page, { width });
        await openSettingsByClick(page);
        const badge = row(page).locator('.settings-cat-badge');
        await expect(badge).toBeVisible();
        await expect(badge).toContainText('1');
        await row(page).click();
        await expect(page.locator('#plugins-page')).toHaveClass(/show/);
        const link = page.locator('[data-plugin-group="official"] [data-jump-update]');
        await expect(link).toBeVisible();
        await expect(link).toContainText('1');
        // 押すと更新のあるカードへ送る
        await link.click();
        await expect(page.locator('.plugin-card-update').first()).toBeInViewport();
        expect(errors).toEqual([]);
    });
}

test('更新が0件の時は、設定の行の札も見出しの横の知らせも出ない (390)', async ({ page }) => {
    const errors = await boot(page, { width: 390, update: false });
    await openSettingsByClick(page);
    await expect(row(page).locator('.settings-cat-badge')).toBeHidden();
    await row(page).click();
    await expect(page.locator('#plugins-page')).toHaveClass(/show/);
    await expect(page.locator('[data-jump-update]')).toHaveCount(0);
    expect(errors).toEqual([]);
});

test('390: 公式の物が全部並び、「更新する」と「URL から入れる」までの送る量が step3 の数を超えない', async ({ page }) => {
    const errors = await boot(page, { width: 390 });
    await openPageFromRow(page);
    // 公式の群に公式の物が全部、拡張の群に自分で入れた物が並ぶ
    const officialIds = await page.locator('[data-plugin-group="official"] .plugin-card-v2').evaluateAll((els) => els.map((e) => e.dataset.pluginId).sort());
    expect(officialIds).toEqual([...STANDARD_IDS].sort());
    await expect(page.locator('[data-plugin-group="own"] .plugin-card-v2')).toHaveCount(2);
    // 「更新する」: 本文を送って届く量 (step3 の実測 402px＋公式が1つ増えた時の1枚分の余裕)。見出しの横のリンクなら 0
    const upd = await sendTo(page, '.plugin-card-update');
    expect(upd).not.toBeNull();
    expect(upd).toBeLessThanOrEqual(402 + 260);
    expect(await sendTo(page, '[data-jump-update]')).toBe(0);
    // 「URL から入れる」: 頭の畳みは送らずに見え、押すとその場で開く (送らない) で URL の欄が画面の中
    const summary = page.locator('#plugin-add-advanced > summary');
    expect(await sendTo(page, '#plugin-add-advanced > summary')).toBe(0);
    const top0 = await page.evaluate(() => document.getElementById('plugins-page-body').scrollTop);
    await summary.click();
    await expect(page.locator('#plugin-add-advanced')).toHaveAttribute('open', '');
    await expect(page.locator('#plugin-repo-url')).toBeInViewport();
    const top1 = await page.evaluate(() => document.getElementById('plugins-page-body').scrollTop);
    expect(Math.abs(top1 - top0)).toBeLessThanOrEqual(1);
    // 横のはみ出し 0
    expect(await page.evaluate(() => { const b = document.getElementById('plugins-page-body'); return b.scrollWidth - b.clientWidth; })).toBe(0);
    expect(errors).toEqual([]);
});

test('既定で畳む所が畳まれている (入れる道・カードの「詳しく」)', async ({ page }) => {
    const errors = await boot(page, { width: 390 });
    await openPageFromRow(page);
    await expect(page.locator('#plugin-add-advanced')).not.toHaveAttribute('open', '');
    await expect(page.locator('#plugin-repo-url')).toBeHidden();
    const more = page.locator('#plugins-page-body .pcard-more');
    expect(await more.count()).toBeGreaterThan(0);
    for (const open of await more.evaluateAll((els) => els.map((e) => e.open === true))) expect(open).toBe(false);
    expect(errors).toEqual([]);
});

test('自分で入れた物が0個の時は、拡張の群に文1行だけを出す', async ({ page }) => {
    const errors = await boot(page, { width: 390, own: false });
    await openPageFromRow(page);
    await expect(page.locator('[data-plugin-group="own"] .plugin-card-v2')).toHaveCount(0);
    await expect(page.locator('[data-plugin-group="own"] .plugin-group-empty')).toHaveText('入れた拡張はまだありません。');
    expect(errors).toEqual([]);
});

test('⌘K の「プラグインを開く」で専用ページが開く (1280)', async ({ page }) => {
    const errors = await boot(page, { width: 1280 });
    await page.keyboard.press('Control+k');
    await expect(page.locator('#cmdk-input')).toBeFocused();
    await page.keyboard.type('プラグインを開く');
    await expect(page.locator('#cmdk-results')).toContainText('プラグインを開く');
    await page.keyboard.press('Enter');
    await expect(page.locator('#plugins-page')).toHaveClass(/show/, { timeout: 15_000 });
    await expect(page.locator('#settings-modal')).toHaveClass(/show/);
    await expect.poll(() => page.evaluate(() => location.hash)).toBe('#/plugins');
    expect(errors).toEqual([]);
});

test('切り替え bookshelf.flag.pluginsPage=0 の時は、行を押すと今の設定の節が開く', async ({ page }) => {
    await page.addInitScript(() => { try { localStorage.setItem('bookshelf.flag.pluginsPage', '0'); } catch (_) { /* no-op */ } });
    const errors = await boot(page, { width: 1280 });
    await openSettingsByClick(page);
    await row(page).click();
    await expect(page.locator('#plugins-section')).toHaveJSProperty('open', true);
    await expect(page.locator('#plugins-section #plugin-list-section')).toBeVisible();
    await expect(page.locator('#plugins-page')).not.toHaveClass(/show/);
    // イシュー#950: 設定の節は今のまま (入れる道の畳みは一覧の後ろ・今の字・開発ガイドの行は節の末尾)
    const order = await page.evaluate(() => {
        const adv = document.getElementById('plugin-add-advanced');
        const list = document.getElementById('plugin-list-section');
        return !!(list.compareDocumentPosition(adv) & Node.DOCUMENT_POSITION_FOLLOWING);
    });
    expect(order).toBe(true);
    await expect(page.locator('#plugins-section #plugin-add-advanced > summary')).toContainText('新しいプラグインを追加');
    await expect(page.locator('#plugins-section > .settings-section-body > .plugin-dev-link')).toHaveCount(1);
    await expect(page.locator('#plugin-add-advanced .plugin-dev-link')).toHaveCount(0);
    expect(errors).toEqual([]);
});

// イシュー#950 (ハヘロ 2026-12-16 09:14「拡張の項目2ヶ所ない？」): 専用ページの入れる入口は頭の畳み1つ
for (const width of [390, 1280]) {
    test(`入れる入口はページの頭の畳み1つで、開発ガイドと入れる道はその中だけ (${width})`, async ({ page }) => {
        const errors = await boot(page, { width });
        await openPageFromRow(page);
        const body = page.locator('#plugins-page-body');
        const adv = page.locator('#plugin-add-advanced');
        // ① 入口は1つ: 頭の畳みだけ・古い字「新しいプラグインを追加」は見えない・畳みは一覧より前
        await expect(page.locator('#plugin-install-jump')).toHaveCount(0);
        await expect(body.locator('details#plugin-add-advanced')).toHaveCount(1);
        await expect(body.getByText('新しいプラグインを追加')).toHaveCount(0);
        await expect(adv.locator('> summary')).toContainText('プラグインを入れる');
        const before = await page.evaluate(() => {
            const a = document.getElementById('plugin-add-advanced');
            const list = document.getElementById('plugin-list-section');
            return !!(a.compareDocumentPosition(list) & Node.DOCUMENT_POSITION_FOLLOWING)
                && document.getElementById('plugins-page-body').firstElementChild === a;
        });
        expect(before).toBe(true);
        // ② 開発ガイドの行は畳みの中だけ: 閉じている時は見えず、開くと見える
        await expect(page.locator('#plugins-page-body > .plugin-dev-link')).toHaveCount(0);
        await expect(adv.locator('.plugin-dev-link')).toHaveCount(1);
        await expect(adv.locator('.plugin-dev-link')).toBeHidden();
        await adv.locator('> summary').click();
        await expect(adv).toHaveAttribute('open', '');
        await expect(adv.locator('.plugin-dev-link')).toBeVisible();
        // ③ 中の見出しは入れる道の語
        await expect(adv.locator('h4.settings-subsection-title')).toHaveText(['GitHub の URL から', '自分で置く']);
        expect(errors).toEqual([]);
    });
}

test('保存先なしで専用ページを開くと、分類マークの意味と絞り込みは出ない (390)', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    const errors = [];
    page.on('pageerror', (e) => errors.push(String(e)));
    await page.goto('index.html#/plugins');
    await waitForAppLoaded(page);
    await expect(page.locator('#plugins-page')).toHaveClass(/show/, { timeout: 15_000 });
    await expect(page.locator('#plugin-list-section')).toContainText('保存先', { timeout: 15_000 });
    await expect(page.locator('#plugins-page-body .plugin-cat-help')).toBeHidden();
    await expect(page.locator('#plugins-page-body .plugin-search-row')).toBeHidden();
    // 入れる入口 (頭の畳み) は出る
    await expect(page.locator('#plugin-add-advanced > summary')).toBeVisible();
    expect(errors).toEqual([]);
});

// イシュー#943 (ハヘロ 2026-12-16 07:59): 説明の文はカードに出さず「詳しく」の中へ畳む。説明が空・長い物でも崩れない
for (const width of [390, 1280]) {
    test(`説明は「詳しく」の中へ畳まれ、空・長い説明でもカードからはみ出さない (${width})`, async ({ page }) => {
        const errors = await boot(page, { width });
        await openPageFromRow(page);
        // 畳んだ形: カードに説明の文は無い
        await expect(page.locator('#plugins-page-body .plugin-card-v2 .plugin-card-desc')).toHaveCount(0);
        const geo = async () => page.evaluate(() => {
            const r = (e) => e.getBoundingClientRect();
            return Array.from(document.querySelectorAll('#plugins-page-body .plugin-card-v2')).map((c) => {
                const cb = r(c);
                const kids = Array.from(c.querySelectorAll('.pcard-head, .plugin-card-actions, .plugin-card-actions > *, .pcard-more-line'))
                    .filter((e) => e.getClientRects().length > 0)
                    .map((e) => { const b = r(e); return { l: Math.round(b.left - cb.left), rgt: Math.round(cb.right - b.right) }; });
                return { id: c.dataset.pluginId, x: Math.round(cb.left), w: Math.round(cb.width), sw: c.scrollWidth - c.clientWidth, minL: Math.min(...kids.map((k) => k.l)), minR: Math.min(...kids.map((k) => k.rgt)) };
            });
        });
        const closed = await geo();
        for (const g of closed) { expect(g.sw, g.id).toBe(0); expect(g.minL, g.id).toBeGreaterThanOrEqual(0); expect(g.minR, g.id).toBeGreaterThanOrEqual(0); }
        // 空の説明 (csv-export) の「詳しく」に説明の行は無い・長い説明 (reading-goal) は開くと全文が中に出る
        const empty = page.locator('.plugin-card-v2[data-plugin-id="csv-export"] .pcard-more');
        await empty.locator('summary').click();
        await expect(empty.locator('.pcard-more-desc')).toHaveCount(0);
        const long = page.locator('.plugin-card-v2[data-plugin-id="reading-goal"] .pcard-more');
        await long.locator('summary').click();
        await expect(long.locator('.pcard-more-desc')).toBeVisible();
        await expect(long.locator('.pcard-more-desc')).toContainText('とても長い英字の続き');
        const opened = await geo();
        for (const g of opened) { expect(g.sw, g.id).toBe(0); expect(g.minL, g.id).toBeGreaterThanOrEqual(0); expect(g.minR, g.id).toBeGreaterThanOrEqual(0); }
        // カードの左端と幅は、開く前と同じ (開いても隣のカードの列がずれない)
        for (const g of opened) {
            const c = closed.find((x) => x.id === g.id);
            expect([g.x, g.w], g.id).toEqual([c.x, c.w]);
        }
        expect(await page.evaluate(() => { const b = document.getElementById('plugins-page-body'); return b.scrollWidth - b.clientWidth; })).toBe(0);
        expect(errors).toEqual([]);
    });
}

// イシュー#990: 保存先が無い間は URL から入れる欄と［インストール］が押せない形 (aria-disabled) で、理由の1行が横に出る。押すと同じ意味の toast
for (const width of [390, 1280]) {
    test(`保存先なし: URL の欄と［インストール］は aria-disabled・理由の1行が出る・押すと toast で止まる (${width})`, async ({ page }) => {
        await page.setViewportSize({ width, height: 844 });
        await page.goto('index.html#/plugins');
        await waitForAppLoaded(page);
        await expect(page.locator('#plugins-page')).toHaveClass(/show/, { timeout: 15_000 });
        await expect(page.locator('#plugin-list-section')).toContainText('保存先', { timeout: 15_000 });
        const adv = page.locator('#plugin-add-advanced');
        if (!(await adv.evaluate((d) => d.open))) await adv.locator('summary').click();
        await expect(page.locator('#plugin-repo-url')).toHaveAttribute('aria-disabled', 'true');
        await expect(page.locator('#install-plugin-btn')).toHaveAttribute('aria-disabled', 'true');
        await expect(page.locator('#plugin-install-reason')).toBeVisible();
        await expect(page.locator('#plugin-install-reason')).toHaveText('先に「同期」で保存先を選ぶと、入れられます。');
        // aria-disabled は Playwright が押せない物として待つ＝force で押す (人の指は届く・押すと理由を知らせる)
        await page.locator('#install-plugin-btn').click({ force: true });
        await expect(page.locator('.toast', { hasText: '先に「同期」で保存先を選んでください。' })).toBeVisible();
        const docW = await page.evaluate(() => document.documentElement.scrollWidth);
        expect(docW).toBeLessThanOrEqual(width);
    });
}

test('保存先あり: URL の欄と［インストール］は押せる形で、理由の1行は出ない (390)', async ({ page }) => {
    await boot(page, { width: 390 });
    await openPageFromRow(page);
    const adv = page.locator('#plugin-add-advanced');
    if (!(await adv.evaluate((d) => d.open))) await adv.locator('summary').click();
    await expect(page.locator('#install-plugin-btn')).not.toHaveAttribute('aria-disabled', 'true');
    await expect(page.locator('#plugin-repo-url')).not.toHaveAttribute('aria-disabled', 'true');
    await expect(page.locator('#plugin-install-reason')).toBeHidden();
});
