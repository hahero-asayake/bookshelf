// イシュー#934 (U-8): Kindle のハイライトをアプリの中で取り込む通しの E2E。
// アプリのボタン → 新しいタブ (偽の read.amazon.co.jp・外へは出さない) → ハイライト用の取込ブックマークの中身を実行
// → opener へ届く → 確認 → 取り込む → 本の詳細に出る (再読み込みなし) → 取り込み直し → 上限の注記 → 貼り付け → 案内2つ。
import { test, expect } from './helpers/test-base.js';
import { bootWithPluginStore, loadedPluginIds, PLUGIN_STORE_BOOKS, PLUGIN_STORE_HUB } from './helpers/plugin-store.js';
import { SORTED_STANDARD_IDS as STANDARD_IDS } from './helpers/standard-plugins.js';

async function boot(page, opts = {}) {
    const mock = await bootWithPluginStore(page, opts);
    await expect.poll(() => loadedPluginIds(page), { timeout: 30_000 }).toEqual([...STANDARD_IDS].sort());
    await page.waitForFunction(() => {
        const loading = document.getElementById('loading');
        return window.bookshelf && !document.querySelector('.status-row.status-checking') && (!loading || loading.style.display === 'none');
    });
    return mock;
}

const openDetail = async (page, asin) => {
    await page.evaluate((a) => { location.hash = `#book/${a}`; }, asin);
    await expect(page.locator('#book-detail-pane')).toContainText(PLUGIN_STORE_BOOKS.find((b) => b.asin === asin).title);
};

// ── 偽のノートブック (作り物の本文) ──
const libraryHtml = (asins) => `<!doctype html><html><body><div id="kp-notebook-library">${asins.map((a) =>
    `<div id="${a}" class="kp-notebook-library-each-book"><h2 class="kp-notebook-searchable">見本 ${a}</h2><p class="kp-notebook-searchable">著者: 見本</p></div>`).join('')}</div></body></html>`;
const row = (text, loc) => `<div class="a-row a-spacing-base"><input type="hidden" id="kp-annotation-location" value="${loc}"><div class="kp-notebook-highlight kp-notebook-highlight-yellow"><span id="highlight">${text}</span></div></div>`;
const bookHtml = (rows, declared) => `<!doctype html><html><body>${declared ? `<span id="kp-notebook-highlights-count">${declared}</span>` : ''}<div id="kp-notebook-annotations">${rows.join('')}</div><input type="hidden" class="kp-notebook-annotations-next-page-start" value=""></body></html>`;

async function routeNotebook(context, state) {
    // 中継へは送らせない (opener の postMessage の経路を通す)
    await context.route(`${PLUGIN_STORE_HUB}/kindle/relay`, (r) => r.fulfill({ status: 500, body: '' }));
    await context.route('https://read.amazon.co.jp/**', async (route) => {
        const u = new URL(route.request().url());
        const asin = u.searchParams.get('asin');
        const body = !asin ? libraryHtml(Object.keys(state.books))
            : bookHtml(state.books[asin].rows, state.books[asin].declared);
        await route.fulfill({ status: 200, contentType: 'text/html; charset=utf-8', body });
    });
}

/** アプリのボタンから新しいタブを開き、そこでハイライト用の取込ブックマークの中身を実行する */
async function runFromApp(page, context) {
    const popupP = page.waitForEvent('popup');
    await page.locator('#open-notebook-for-highlights').click();
    const popup = await popupP;
    await popup.waitForLoadState('domcontentloaded');
    expect(new URL(popup.url()).hostname).toBe('read.amazon.co.jp');
    // 受信待ちの文はハイライト向け (蔵書の「本の一覧が出ます」ではない)
    await expect(page.locator('#import-relay-status [data-relay-wait-text]')).toContainText('取り込む前の確認が出ます');
    // 利用者がブックマークバーへドラッグする物 (欄のリンクの href) をそのまま使う
    const href = await page.locator('#kindle-hl-bookmarklet-link').getAttribute('href');
    const code = decodeURIComponent(href.slice('javascript:'.length));
    await popup.evaluate((src) => { window.close = () => {}; eval(src); }, code);
    return popup;
}

test.describe('Kindle のハイライトの取込 (イシュー#934)', () => {
    test('ボタン→ノートブック→確認→取り込む→本の詳細に出る→取り込み直しで件数と日時が変わる→上限の注記 (再読み込みなし)', async ({ page, context }) => {
        const mock = await boot(page);
        const state = {
            books: {
                B0PS000001: { rows: [row('見本の文その一。', 10), row('見本の文その二。', 20)] },
                B0PS000002: { rows: [row('上限の本の見本の文。', 5)], declared: 5 }
            }
        };
        await routeNotebook(context, state);
        await openDetail(page, 'B0PS000001');
        const loadsBefore = await page.evaluate(() => performance.getEntriesByType('navigation').length);

        await page.evaluate(() => window.bookshelf.showImportModal());
        await expect(page.locator('#import-hl-lane')).toBeVisible();
        await expect(page.locator('#hl-import-last')).toHaveText('まだ取り込んでいません');
        await expect(page.locator('#kindle-hl-bookmarklet-link')).toHaveAttribute('href', /^javascript:/);

        await runFromApp(page, context);
        const confirm = page.locator('#hl-import-confirm');
        await expect(confirm).toBeVisible({ timeout: 20_000 });
        await expect(confirm).toContainText('2冊・3件のハイライトを取り込みます。');
        await expect(confirm).toContainText('出版社の設定で一部が欠ける本：1冊');
        await page.locator('#hl-import-apply').click();
        await expect(page.locator('.toast', { hasText: 'ハイライトを取り込みました（2冊・3件）' })).toBeVisible();
        const result = page.locator('#hl-import-result');
        await expect(result).toContainText('時点のハイライトを取り込みました（2冊・3件）。');
        await expect(result).toContainText('出版社の設定で一部が欠ける本：1冊');
        await expect(result).not.toContainText('古い版');
        await expect(page.locator('#hl-import-last')).toContainText('（2冊・3件）');
        const first = await page.evaluate(async () => (await window.bookshelf.highlights.info()).importedAt);
        expect(JSON.parse(mock.store.get('private/highlights.json')).stats).toEqual({ books: 2, items: 3, limitedBooks: 1 });

        // 本の詳細 (取込の画面の後ろで開いたまま) にハイライトが出る
        const sec = page.locator('#book-detail-pane .plugin-detail-section[data-plugin-section="highlights"]');
        await expect(sec).toContainText('ハイライト (2)');
        await expect(sec.locator('.hl-imported')).toContainText('時点の取り込み');

        // Kindle 側で1件足した → 取り込み直す
        state.books.B0PS000001.rows.push(row('後から足した見本の文。', 30));
        await page.waitForTimeout(1100); // 取込日時 (ISO・ミリ秒) が前回と同じにならないように
        await runFromApp(page, context);
        await expect(confirm).toBeVisible({ timeout: 20_000 });
        await expect(confirm).toContainText('2冊・4件のハイライトを取り込みます。');
        await expect(confirm).toContainText('の取り込みは置き換わります。');
        await page.locator('#hl-import-apply').click();
        await expect(result).toContainText('（2冊・4件）');
        await expect(sec).toContainText('ハイライト (3)');
        await expect(sec).toContainText('後から足した見本の文。');
        const second = await page.evaluate(async () => (await window.bookshelf.highlights.info()).importedAt);
        expect(second).not.toBe(first);

        // 上限の本の注記が本の詳細に出る
        await page.evaluate(() => window.bookshelf.closeImportModal());
        await openDetail(page, 'B0PS000002');
        await expect(page.locator('#book-detail-pane .hl-limited')).toContainText('Amazon の表示は 5 件');
        expect(await page.evaluate(() => performance.getEntriesByType('navigation').length)).toBe(loadsBefore);
    });

    test('貼り付けの経路: ブックマークがコピーした物を貼ると、蔵書ではなくハイライトの確認が出て取り込める。聞く標準機能が無ければ案内を出す', async ({ page }) => {
        await boot(page);
        await page.evaluate(() => window.bookshelf.showImportModal());
        const payload = { type: 'kindleHighlightsExport', items: [{ asin: 'B0PS000003', title: 't3', author: 'a', items: [{ text: '貼り付けの見本の文。', location: 7 }] }] };
        await page.locator('#import-method-data').evaluate((d) => { d.open = true; });
        await page.locator('#kindle-paste-input').fill(JSON.stringify(payload));
        await page.locator('#import-from-paste').click();
        await expect(page.locator('#hl-import-confirm')).toContainText('1冊・1件のハイライトを取り込みます。');
        await expect(page.locator('#hl-import-confirm')).toContainText('Amazon のノートブックに全部は出ない本があります');
        await expect(page.locator('#book-selection')).toBeHidden(); // 蔵書の選択は出ない
        // 古い版の標準機能 (highlights:updated を聞かない) を作る
        await page.evaluate(() => window.bookshelfAPI._bus._handlers.delete('highlights:updated'));
        await page.locator('#hl-import-apply').click();
        await expect(page.locator('#hl-import-result')).toContainText('（1冊・1件）');
        await expect(page.locator('#hl-import-result')).toContainText('ハイライトを表示する公式のプラグインが入っていないか、古い版です。');
    });

    test('保存先が未設定なら、ハイライトの欄に保存先の案内を出し「Amazon のノートブックを開く」を押せない', async ({ page }) => {
        await page.addInitScript(() => { localStorage.setItem('bookshelf_sync', JSON.stringify({ method: 'local' })); });
        await page.goto('index.html');
        await page.waitForFunction(() => window.bookshelf && typeof window.bookshelf.showImportModal === 'function');
        await page.evaluate(() => window.bookshelf.showImportModal());
        await expect(page.locator('#hl-import-notice')).toContainText('ハイライトの取り込みには保存先が要ります。');
        await expect(page.locator('#open-notebook-for-highlights')).toBeDisabled();
    });
});
