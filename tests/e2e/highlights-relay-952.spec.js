// イシュー#952 (#934 の未確認分): Kindle のハイライトの取込を「ハブの中継」の道で通す E2E。
// アプリのボタン → window.open (URL に bs_relay・bs_hub) → 中継の受け取り (_startKindleRelayPoll に渡した onItems)
// → 取り込む前の確認 → 取り込む → 本の詳細に件数が出る。
// opener の postMessage の道を混ぜないため、開いた popup は閉じ、opener の無い新しいページで同じ URL を開いて
// ハイライト用の取込ブックマークの中身を実行する。中継の POST は模擬が控え、GET で返す (最初の GET は「まだ」)。
import { test, expect } from './helpers/test-base.js';
import { bootWithPluginStore, loadedPluginIds, PLUGIN_STORE_BOOKS, PLUGIN_STORE_HUB } from './helpers/plugin-store.js';
import { SORTED_STANDARD_IDS as STANDARD_IDS } from './helpers/standard-plugins.js';
import { openImportPage, openImportHighlights } from './helpers/import.js';

async function boot(page) {
    const mock = await bootWithPluginStore(page);
    await expect.poll(() => loadedPluginIds(page), { timeout: 30_000 }).toEqual([...STANDARD_IDS].sort());
    await page.waitForFunction(() => {
        const loading = document.getElementById('loading');
        return window.bookshelf && !document.querySelector('.status-row.status-checking') && (!loading || loading.style.display === 'none');
    });
    return mock;
}

// ── 偽のノートブック (作り物の本文) ──
const libraryHtml = (asins) => `<!doctype html><html><body><div id="kp-notebook-library">${asins.map((a) =>
    `<div id="${a}" class="kp-notebook-library-each-book"><h2 class="kp-notebook-searchable">見本 ${a}</h2><p class="kp-notebook-searchable">著者: 見本</p></div>`).join('')}</div></body></html>`;
const row = (text, loc) => `<div class="a-row a-spacing-base"><input type="hidden" id="kp-annotation-location" value="${loc}"><div class="kp-notebook-highlight kp-notebook-highlight-yellow"><span id="highlight">${text}</span></div></div>`;
const bookHtml = (rows) => `<!doctype html><html><body><div id="kp-notebook-annotations">${rows.join('')}</div><input type="hidden" class="kp-notebook-annotations-next-page-start" value=""></body></html>`;

const CORS = {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type'
};

test.describe('Kindle のハイライトの取込・ハブの中継の道 (イシュー#952)', () => {
    test('ボタン→中継へ送る→アプリが中継から受け取る (onItems)→確認→取り込む→本の詳細に件数が出る', async ({ page, context }) => {
        const mock = await boot(page);
        const books = {
            B0PS000001: [row('中継の見本の文その一。', 10), row('中継の見本の文その二。', 20)],
            B0PS000002: [row('中継の見本の文その三。', 5)]
        };
        await context.route('https://read.amazon.co.jp/**', async (route) => {
            const asin = new URL(route.request().url()).searchParams.get('asin');
            const body = !asin ? libraryHtml(Object.keys(books)) : bookHtml(books[asin]);
            await route.fulfill({ status: 200, contentType: 'text/html; charset=utf-8', body });
        });

        // 中継の模擬: POST を控え、GET で返す。最初の GET は「まだ」(items 無し)
        const relay = { posted: null, postCount: 0, gets: 0, getsBeforePost: 0 };
        await context.route(`${PLUGIN_STORE_HUB}/kindle/relay`, async (route) => {
            const req = route.request();
            if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: CORS, body: '' });
            relay.posted = JSON.parse(req.postData());
            relay.postCount++;
            return route.fulfill({ status: 200, headers: CORS, contentType: 'application/json', body: '{"ok":true}' });
        });
        // アプリのページの GET (page.route は boot の模擬より後に足した物が先に当たる)
        await page.route(`${PLUGIN_STORE_HUB}/kindle/relay/*`, async (route) => {
            const id = new URL(route.request().url()).pathname.split('/').pop();
            relay.gets++;
            if (!relay.posted || relay.posted.id !== id) {
                relay.getsBeforePost++;
                return route.fulfill({ status: 200, contentType: 'application/json', body: '{}' });
            }
            return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ items: relay.posted.items }) });
        });

        await page.evaluate((a) => { location.hash = `#book/${a}`; }, 'B0PS000001');
        await expect(page.locator('#book-detail-pane')).toContainText(PLUGIN_STORE_BOOKS.find((b) => b.asin === 'B0PS000001').title);
        await openImportPage(page);
        await openImportHighlights(page);

        // アプリのボタン → popup の URL から bs_relay・bs_hub を取り、popup は閉じる
        const popupP = page.waitForEvent('popup');
        await page.locator('#open-notebook-for-highlights').click();
        const popup = await popupP;
        const url = popup.url();
        const qs = new URL(url).searchParams;
        expect(qs.get('bs_relay')).toMatch(/^[0-9a-f-]{36}$/);
        expect(qs.get('bs_hub')).toBe(PLUGIN_STORE_HUB);
        await popup.close();
        await expect(page.locator('#import-relay-status [data-relay-wait-text]')).toContainText('取り込む前の確認が出ます');
        // 送る前に少なくとも1回は「まだ」を受けている (3秒おき)
        await expect.poll(() => relay.getsBeforePost, { timeout: 10_000 }).toBeGreaterThan(0);

        // opener の無い新しいページで同じ URL を開き、ハイライト用の取込ブックマークの中身を実行する
        const phone = await context.newPage();
        await phone.goto(url);
        expect(await phone.evaluate(() => window.opener)).toBeNull();
        const href = await page.locator('#kindle-hl-bookmarklet-link').getAttribute('href');
        const code = decodeURIComponent(href.slice('javascript:'.length));
        await phone.evaluate((src) => { window.close = () => {}; eval(src); }, code);
        await expect.poll(() => relay.postCount, { timeout: 20_000 }).toBe(1);
        expect(relay.posted.id).toBe(qs.get('bs_relay'));

        // アプリが中継から受け取る → onItems → 取り込む前の確認
        const confirm = page.locator('#hl-import-confirm');
        await expect(confirm).toBeVisible({ timeout: 20_000 });
        await expect(confirm).toContainText('2冊・3件のハイライトを取り込みます。');
        // 蔵書の流れ (本の選択) へは行かない
        await expect(page.locator('.toast', { hasText: '冊の一覧が届きました' })).toHaveCount(0);
        await page.locator('#hl-import-apply').click();
        await expect(page.locator('.toast', { hasText: 'ハイライトを取り込みました（2冊・3件）' })).toBeVisible();
        expect(JSON.parse(mock.store.get('private/highlights.json')).stats).toEqual({ books: 2, items: 3, limitedBooks: 0 });

        // 本の詳細 (取込の画面の後ろで開いたまま) に件数が出る
        const sec = page.locator('#book-detail-pane .plugin-detail-section[data-plugin-section="highlights"]');
        await expect(sec).toContainText('ハイライト (2)');
        await expect(sec).toContainText('中継の見本の文その二。');

        // 受け取った後は待ちが止まる (GET が増えない)
        const getsAfter = relay.gets;
        await page.waitForTimeout(3500);
        expect(relay.gets).toBe(getsAfter);
        await phone.close();
    });
});
