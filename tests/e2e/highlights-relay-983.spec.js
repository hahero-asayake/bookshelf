// イシュー#983: Kindle の受信待ちを落とさない (再読み込みの後に続ける・待ちが止まった後に押された分を拾う・
// ハブにつながらない事を見せる・ASIN でない本で全部を落とさない)。蔵書の待ちも同じ仕組みに載る (⑤)。
// 作法は highlights-relay-952 と同じ: アプリのボタン → popup の URL から bs_relay を取り、popup は閉じる
// (opener の postMessage の道を混ぜない)。中継の模擬はハブと同じく「1回読むと消える」。
import { test, expect } from './helpers/test-base.js';
import { bootWithPluginStore, loadedPluginIds, PLUGIN_STORE_BOOKS, PLUGIN_STORE_HUB } from './helpers/plugin-store.js';
import { SORTED_STANDARD_IDS as STANDARD_IDS } from './helpers/standard-plugins.js';
import { openImportPage, openImportHighlights } from './helpers/import.js';

const appReady = (page) => page.waitForFunction(() => {
    const loading = document.getElementById('loading');
    return window.bookshelf && !document.querySelector('.status-row.status-checking') && (!loading || loading.style.display === 'none');
});

async function boot(page) {
    const mock = await bootWithPluginStore(page);
    await expect.poll(() => loadedPluginIds(page), { timeout: 30_000 }).toEqual([...STANDARD_IDS].sort());
    await appReady(page);
    return mock;
}

async function reload(page) {
    await page.reload();
    await expect.poll(() => loadedPluginIds(page), { timeout: 30_000 }).toEqual([...STANDARD_IDS].sort());
    await appReady(page);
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

/**
 * 中継の模擬。POST は id ごとに控え、GET は1回読むと消す (ハブと同じ1回限り)。
 * failGets の回数だけ GET を 500 にする (ハブの不通)。
 */
async function installRelay(page, context) {
    const relay = { box: new Map(), posts: 0, gets: 0, failGets: 0, failed: 0 };
    await context.route(`${PLUGIN_STORE_HUB}/kindle/relay`, async (route) => {
        const req = route.request();
        if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: CORS, body: '' });
        const body = JSON.parse(req.postData());
        relay.box.set(body.id, body.items);
        relay.posts++;
        return route.fulfill({ status: 200, headers: CORS, contentType: 'application/json', body: '{"ok":true}' });
    });
    await page.route(`${PLUGIN_STORE_HUB}/kindle/relay/*`, async (route) => {
        const id = new URL(route.request().url()).pathname.split('/').pop();
        relay.gets++;
        if (relay.failGets > 0) { relay.failGets--; relay.failed++; return route.fulfill({ status: 500, body: '' }); }
        const items = relay.box.has(id) ? relay.box.get(id) : null;
        relay.box.delete(id);
        return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ items }) });
    });
    return relay;
}

async function installNotebook(context, books) {
    await context.route('https://read.amazon.co.jp/**', async (route) => {
        const asin = new URL(route.request().url()).searchParams.get('asin');
        const body = !asin ? libraryHtml(Object.keys(books)) : bookHtml(books[asin] || []);
        await route.fulfill({ status: 200, contentType: 'text/html; charset=utf-8', body });
    });
}

/** アプリのボタンで待ち始め、popup の URL (bs_relay 入り) を返す。popup は閉じる */
async function startWait(page, buttonSel) {
    const popupP = page.waitForEvent('popup');
    await page.locator(buttonSel).click();
    const popup = await popupP;
    const url = popup.url();
    await popup.close();
    const id = new URL(url).searchParams.get('bs_relay');
    expect(id).toMatch(/^[0-9a-f-]{36}$/);
    return { url, id };
}

/** opener の無いページから中継へ POST する (ブックマークが送るのと同じ形) */
async function postRelay(context, url, id, items) {
    const p = await context.newPage();
    await p.goto(url);
    const status = await p.evaluate(async ({ hub, id, items }) => {
        const r = await fetch(`${hub}/kindle/relay`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id, items }) });
        return r.status;
    }, { hub: PLUGIN_STORE_HUB, id, items });
    expect(status).toBe(200);
    await p.close();
}

const backToTab = (page) => page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
const hlItem = (asin, texts) => ({ asin, title: `見本 ${asin}`, author: '見本', items: texts.map((t, i) => ({ text: t, location: String(10 + i) })) });

async function openHighlightsLane(page) {
    await openImportPage(page);
    await openImportHighlights(page);
}

test.describe('Kindle の受信待ちを落とさない (イシュー#983)', () => {
    test('① 再読み込みの後も同じ id で待ちを続け、ブックマークの送りを受け取る→取り込む→保存先と本の詳細', async ({ page, context }) => {
        const mock = await boot(page);
        const relay = await installRelay(page, context);
        await installNotebook(context, {
            B0PS000001: [row('再開の見本の文その一。', 10), row('再開の見本の文その二。', 20)],
            B0PS000002: [row('再開の見本の文その三。', 5)]
        });
        await page.evaluate((a) => { location.hash = `#book/${a}`; }, 'B0PS000001');
        await expect(page.locator('#book-detail-pane')).toContainText(PLUGIN_STORE_BOOKS.find((b) => b.asin === 'B0PS000001').title);
        await openHighlightsLane(page);
        // ブックマークの中身は取込の画面が描く (再読み込みの後は画面を開いていないので、先に読んでおく)
        const href = await page.locator('#kindle-hl-bookmarklet-link').getAttribute('href');
        expect(href.startsWith('javascript:')).toBe(true);
        const { url, id } = await startWait(page, '#open-notebook-for-highlights');

        // 送る前にページを読み込み直す → 起動の後に同じ id で待ちが再開する
        await reload(page);
        await expect(page.locator('.toast', { hasText: 'Amazon から届くのを続けて待っています' })).toBeVisible();
        const getsAtResume = relay.gets;
        await expect.poll(() => relay.gets, { timeout: 10_000 }).toBeGreaterThan(getsAtResume);

        // opener の無い新しいページで、ハイライト用の取込ブックマークの中身を実行する (中継の POST)
        const phone = await context.newPage();
        await phone.goto(url);
        expect(await phone.evaluate(() => window.opener)).toBeNull();
        const code = decodeURIComponent(href.slice('javascript:'.length));
        await phone.evaluate((src) => { window.close = () => {}; eval(src); }, code);
        await expect.poll(() => relay.posts, { timeout: 20_000 }).toBe(1);
        await phone.close();

        const confirm = page.locator('#hl-import-confirm');
        await expect(confirm).toBeVisible({ timeout: 20_000 });
        await expect(confirm).toContainText('2冊・3件のハイライトを取り込みます。');
        expect(relay.box.has(id)).toBe(false); // 再開した待ちがこの id を読んだ
        await page.locator('#hl-import-apply').click();
        await expect(page.locator('.toast', { hasText: 'ハイライトを取り込みました（2冊・3件）' })).toBeVisible();
        const saved = JSON.parse(mock.store.get('private/highlights.json'));
        expect(saved.stats).toEqual({ books: 2, items: 3, limitedBooks: 0 });
        expect(Object.keys(saved.books).sort()).toEqual(['B0PS000001', 'B0PS000002']);

        // 本の詳細を開き直す (再読み込みで閉じている) → ハイライトの節
        await page.evaluate(() => window.bookshelf.closeImportModal());
        await page.evaluate(() => { location.hash = '#'; });
        await page.evaluate((a) => { location.hash = `#book/${a}`; }, 'B0PS000001');
        await expect(page.locator('#book-detail-pane')).toContainText(PLUGIN_STORE_BOOKS.find((b) => b.asin === 'B0PS000001').title);

        const sec = page.locator('#book-detail-pane .plugin-detail-section[data-plugin-section="highlights"]');
        await expect(sec).toContainText('ハイライト (2)');
        await expect(sec).toContainText('再開の見本の文その二。');
    });

    test('② 「待機をやめる」の後に送られた分を、タブへ戻った時に拾う。届いた後の押し直しも拾う', async ({ page, context }) => {
        await boot(page);
        const relay = await installRelay(page, context);
        await installNotebook(context, {});
        await openHighlightsLane(page);
        const { url, id } = await startWait(page, '#open-notebook-for-highlights');
        await page.locator('#cancel-relay-wait').click();
        await expect(page.locator('.toast', { hasText: '受信待ちを中止しました。' })).toBeVisible();
        await expect(page.locator('#import-relay-status')).toBeHidden();
        await page.evaluate(() => window.bookshelf.closeImportModal());

        // 待ちが止まった後に Amazon 側で押された → タブへ戻る → 確認が出る
        await postRelay(context, url, id, [hlItem('B0PS000001', ['押し直しの文その一。'])]);
        await backToTab(page);
        const confirm = page.locator('#hl-import-confirm');
        await expect(confirm).toBeVisible();
        await expect(confirm).toContainText('1冊・1件のハイライトを取り込みます。');
        await expect.poll(() => relay.box.has(id)).toBe(false);

        // 届いた後にもう一度送られた → 戻る → 確認が出直す (中身は新しい方)
        await page.locator('#hl-import-cancel').click();
        await expect(confirm).toBeHidden();
        await postRelay(context, url, id, [hlItem('B0PS000001', ['一。']), hlItem('B0PS000002', ['二。', '三。'])]);
        await backToTab(page);
        await expect(confirm).toBeVisible();
        await expect(confirm).toContainText('2冊・3件のハイライトを取り込みます。');
    });

    test('③ ASIN が英数10桁でない本は外し、外した冊数を確認に出し、正しい本だけを保存先に書く', async ({ page, context }) => {
        const mock = await boot(page);
        const relay = await installRelay(page, context);
        await installNotebook(context, {});
        await openHighlightsLane(page);
        const { url, id } = await startWait(page, '#open-notebook-for-highlights');
        await postRelay(context, url, id, [hlItem('PDOC-personal-01', ['個人の文書の文。']), hlItem('B0PS000002', ['正しい本の文。'])]);
        const confirm = page.locator('#hl-import-confirm');
        await expect(confirm).toBeVisible({ timeout: 10_000 });
        await expect(confirm).toContainText('1冊・1件のハイライトを取り込みます。');
        await expect(confirm).toContainText('ASIN の無い本（1冊）は取り込みません。');
        expect(relay.box.has(id)).toBe(false);
        await page.locator('#hl-import-apply').click();
        await expect(page.locator('.toast', { hasText: 'ハイライトを取り込みました（1冊・1件）' })).toBeVisible();
        const saved = JSON.parse(mock.store.get('private/highlights.json'));
        expect(Object.keys(saved.books)).toEqual(['B0PS000002']);
        expect(saved.stats).toEqual({ books: 1, items: 1, limitedBooks: 0 });
    });

    test('④ 中継の GET が5回続けて失敗すると待ちの文を替え、通ったら戻して受け取る', async ({ page, context }) => {
        await boot(page);
        const relay = await installRelay(page, context);
        await installNotebook(context, {});
        relay.failGets = 5;
        await openHighlightsLane(page);
        const { url, id } = await startWait(page, '#open-notebook-for-highlights');
        const text = page.locator('#import-relay-status [data-relay-wait-text]');
        await expect(text).toContainText('サーバーにつながりません。', { timeout: 25_000 });
        expect(relay.failed).toBe(5);
        await expect(text).toContainText('取り込む前の確認が出ます', { timeout: 10_000 });
        await postRelay(context, url, id, [hlItem('B0PS000001', ['つながった後の文。'])]);
        const confirm = page.locator('#hl-import-confirm');
        await expect(confirm).toBeVisible({ timeout: 10_000 });
        await expect(confirm).toContainText('1冊・1件のハイライトを取り込みます。');
    });

    test('⑤ 蔵書の待ちも、再読み込みの後に同じ id で続けて一覧を出す', async ({ page, context }) => {
        await boot(page);
        const relay = await installRelay(page, context);
        await context.route('https://www.amazon.co.jp/**', (route) => route.fulfill({ status: 200, contentType: 'text/html; charset=utf-8', body: '<!doctype html><html><body>蔵書の見本</body></html>' }));
        await page.evaluate(() => window.bookshelf.showImportModal());
        await expect(page.locator('#open-amazon-for-import')).toBeVisible();
        const { url, id } = await startWait(page, '#open-amazon-for-import');
        await reload(page);
        await expect(page.locator('.toast', { hasText: 'Amazon から届くのを続けて待っています' })).toBeVisible();
        await postRelay(context, url, id, [
            { asin: 'B0NEW98301', title: '再開の見本の本一', authors: '見本', acquiredTime: 1766000000000, readStatus: 'UNKNOWN' },
            { asin: 'B0NEW98302', title: '再開の見本の本二', authors: '見本', acquiredTime: 1766000000000, readStatus: 'UNKNOWN' }
        ]);
        await expect(page.locator('.toast', { hasText: '2冊の一覧が届きました。' })).toBeVisible({ timeout: 10_000 });
        await expect(page.locator('#book-selection')).toBeVisible();
        await expect(page.locator('#book-selection')).toContainText('再開の見本の本一');
        expect(relay.box.has(id)).toBe(false);
    });
});
