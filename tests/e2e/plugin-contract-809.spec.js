// プラグイン API (forPlugin 40)・イベント 14・公開ページへの差し込みを、試験用プラグイン probe-809 で通す (イシュー#809 step2)。
// probe は保存先 (helpers/plugin-store.js の模擬ハブ) の plugins/probe-809/ に置き、起動の読込から activate させる。
// activate の中で呼んだ結果とイベントの受信は window.__probe809 に積む。イベントは人の操作で起こす。
import { test, expect } from './helpers/test-base.js';
import { bootWithPluginStore, loadedPluginIds, PLUGIN_STORE_BOOKS } from './helpers/plugin-store.js';
import { openCommandPalette } from './helpers/nav.js';
import { addBlock, openArtSheet, closeArtSheet, enterArtEdit, fillArtTitle } from './helpers/art-editor.js';
import { SORTED_STANDARD_IDS as STANDARD_IDS } from './helpers/standard-plugins.js';
import { leaveShelves } from './helpers/shelves-page.js';

const PROBE = 'probe-809';
const EVENTS = ['book:added', 'book:updated', 'book:removed', 'books:changed', 'bookshelf:created', 'bookshelf:updated', 'bookshelf:removed',
    'note:updated', 'export:before', 'export:after', 'sync:completed', 'ui:books-rendered', 'ui:book-detail-rendered', 'ui:book-modal-opened'];

// 公開名義 (イシュー#904: 名前が空だと公開が止まる＝公開する試験は保存先の settings に入れておく)
const PUB_NAME = 'テスト太郎';
const manifest = (extra = {}) => JSON.stringify({ id: PROBE, name: '試験 809', version: '0.0.1', publishable: true, files: ['index.js'], dependencies: [], ...extra });

// 試験用プラグイン本体 (plugins-sample には足さない)
const PROBE_JS = `
export async function activate(api) {
    const P = window.__probe809 = { calls: {}, events: [], errors: [] };
    const rec = (k, fn) => { try { P.calls[k] = fn(); } catch (e) { P.errors.push(k + ': ' + e.message); } };
    for (const ev of ${JSON.stringify(EVENTS)}) api.on(ev, (payload) => P.events.push({ ev, payload: JSON.parse(JSON.stringify(payload ?? null)) }));
    rec('getBooks', () => api.getBooks().map(b => b.asin));
    rec('getBook', () => (api.getBook('B0PS000001') || {}).title);
    rec('getNotes', () => typeof api.getNotes());
    rec('getNote', () => api.getNote('B0PS000001'));
    rec('getBookshelves', () => api.getBookshelves().map(s => s.slug || s.id));
    rec('getBookshelfBySlug', () => !!api.getBookshelfBySlug('manga'));
    rec('getBookshelf', () => { const s = api.getBookshelfBySlug('manga'); return s ? !!api.getBookshelf(s.internalId || s.id) : null; });
    rec('getCurrentBookshelf', () => typeof api.getCurrentBookshelf());
    rec('getAmazonUrl', () => api.getAmazonUrl('B0PS000001'));
    rec('getProductImageUrl', () => typeof api.getProductImageUrl('B0PS000001'));
    rec('effectiveAsin', () => api.effectiveAsin('B0PS000001'));
    api.addUIButton({ id: 'probe-btn', label: '試験ボタン', title: '試験ボタン809', iconName: 'flask-conical', onClick: () => { P.btnClicks = (P.btnClicks || 0) + 1; api.setUIButtonActive('probe-btn', true); } });
    api.addUIButton({ id: 'probe-btn-gone', label: '消すボタン', title: '消すボタン809', onClick: () => {} });
    api.removeUIButton('probe-btn-gone');
    api.registerCommand({ id: 'probe-cmd', title: '試験コマンド809', keywords: 'probe', run: () => { P.cmdRuns = (P.cmdRuns || 0) + 1; } });
    api.registerCommand({ id: 'probe-cmd-gone', title: '消すコマンド809', run: () => {} });
    api.removeCommand('probe-cmd-gone');
    api.registerWidget({ id: 'probe-w', label: '試験ウィジェット809', icon: 'flask-conical', defaultSpan: 4, allowedSpans: [4], render(host) { host.innerHTML = '<p class="probe-w-body">試験ウィジェットの中身</p>'; } });
    api.registerDetailSection({ id: 'probe-sec', render(host, book, ctx) { P.secCtx = { asin: book && book.asin, hasShelf: !!(ctx && 'bookshelf' in ctx) }; host.innerHTML = '<p class="probe-sec-body">試験の節:' + (book ? book.asin : '') + '</p>'; } });
    api.registerDetailSection({ id: 'probe-sec-gone', render(host) { host.innerHTML = '<p class="probe-sec-gone">消す節</p>'; } });
    api.removeDetailSection('probe-sec-gone');
    api.registerSettings((host) => { host.innerHTML = '<p class="probe-set">試験の設定</p>'; });
    rec('getConfig0', () => JSON.stringify(api.getConfig() || {}));
    try { await api.setConfig({ k: 1 }); P.calls.getConfig1 = JSON.stringify(api.getConfig()); } catch (e) { P.errors.push('setConfig: ' + e.message); }
    api.registerBookFilter((books) => (window.__probeFilterOn ? books.filter(b => b.asin !== 'B0PS000005') : books));
    rec('registerActiveFilter', () => typeof api.registerActiveFilter({ id: 'probe-af', label: '試験の絞り込み', isActive: () => !!window.__probeFilterOn, clear: () => { window.__probeFilterOn = false; } }));
    api.registerExportTransform((data) => { P.exportTransformed = (P.exportTransformed || 0) + 1; return data; });
    rec('registerArticleLayout', () => typeof api.registerArticleLayout({ id: 'probe-layout', label: '試験の形809' }));
    rec('registerArticleColor', () => typeof api.registerArticleColor({ id: 'probe-color', label: '試験の色809' }));
    rec('registerBookMemoTemplate', () => typeof api.registerBookMemoTemplate({ id: 'probe-memo', label: '試験の雛形809', build: () => '## 試験809' }));
    rec('bookMemoTemplateApi', () => api.bookMemoTemplateApi);
    rec('registerBookMemoTemplateForNewFalse', () => api.registerBookMemoTemplate({ id: 'probe-memo-pick', label: '試験の選ぶだけ819', forNew: false, build: () => '## 選ぶだけ819' }).forNew);
    api.injectCSS('probe-css', 'body { --probe809: 1; }');
    api.injectCSS('probe-css-gone', 'body { --probe809gone: 1; }');
    api.removeCSS('probe-css-gone');
    try { await api.writePluginFile('rt.txt', 'こんにちは809'); P.calls.readBack = await api.readPluginFile('rt.txt'); } catch (e) { P.errors.push('write/read: ' + e.message); }
    try { P.calls.readMissing = await api.readPluginFile('nope.txt'); } catch (e) { P.calls.readMissing = 'throw: ' + e.message; }
    try { P.calls.readFail = await api.readPluginFile('fail.txt'); } catch (e) { P.calls.readFail = 'throw: ' + e.message; }
    P.api = api; // 後から openOverlay・updateNote を人の操作の代わりに呼ぶ時用 (コアの入口を通す)
    P.ready = true;
}
`;

const SHELVES = {
    'private/bookshelves.json': JSON.stringify({ bookshelves: [
        { internalId: 'psall001', slug: 'all', name: 'すべて', isSpecial: true },
        { internalId: 'psmanga01', slug: 'manga', name: '漫画', parent: null }
    ] }),
    'private/bookshelves/manga.json': JSON.stringify({ books: ['B0PS000001', 'B0PS000002'] })
};

async function boot(page, opts = {}) {
    const mock = await bootWithPluginStore(page, opts);
    const want = [...new Set([...STANDARD_IDS, ...Object.keys(opts.plugins || {})])].filter((id) => !(opts.expectMissing || []).includes(id)).sort();
    if (!opts.skipLoadedCheck) await expect.poll(() => loadedPluginIds(page), { timeout: 30_000 }).toEqual(want);
    await page.waitForFunction(() => {
        const loading = document.getElementById('loading');
        return window.bookshelf && !document.querySelector('.status-row.status-checking') && (!loading || loading.style.display === 'none');
    });
    return mock;
}
const probe = (page) => page.evaluate(() => { const p = window.__probe809; if (!p) return null; const { api, ...rest } = p; return JSON.parse(JSON.stringify(rest)); });
const evNames = async (page) => ((await probe(page)) || { events: [] }).events.map((e) => e.ev);

test.describe('プラグイン API・イベントを試験用プラグインで通す (イシュー#809 step2)', () => {
    test('読み・登録の口: activate の中の結果と画面に出る所', async ({ page }) => {
        const { store } = await boot(page, { plugins: { [PROBE]: { 'manifest.json': manifest(), 'index.js': PROBE_JS } }, files: SHELVES, failGet: (p) => p === `plugins/${PROBE}/data/fail.txt` });
        await expect.poll(async () => (await probe(page))?.ready).toBe(true);
        const P = await probe(page);
        test.info().annotations.push({ type: 'probe', description: JSON.stringify(P.calls) });
        expect(P.errors, '呼んで例外になった口').toEqual([]);
        expect(P.calls.getBooks.sort()).toEqual(PLUGIN_STORE_BOOKS.map((b) => b.asin).sort());
        expect(P.calls.getBook).toBe('テスト漫画 1');
        expect(P.calls.getBookshelves).toEqual(expect.arrayContaining(['manga']));
        expect(P.calls.getBookshelfBySlug).toBe(true);
        expect(P.calls.getBookshelf).toBe(true);
        expect(P.calls.getAmazonUrl).toContain('B0PS000001');
        expect(P.calls.effectiveAsin).toBe('B0PS000001');
        expect(P.calls.registerBookMemoTemplate, 'registerBookMemoTemplate (#818)').toBe('object');
        expect(P.calls.bookMemoTemplateApi, 'bookMemoTemplateApi (#819 の版の印)').toBe(2);
        expect(P.calls.registerBookMemoTemplateForNewFalse, 'registerBookMemoTemplate の forNew:false (#819)').toBe(false);
        // forNew:false は新しいメモには使わず、エディタの一覧にだけ出る (#819)
        const tplList = await page.evaluate(() => window.bookshelf.pluginAPI.getBookMemoTemplateList().filter((t) => t.pluginId === 'probe-809'));
        expect(tplList.map((t) => [t.label, t.forNew])).toEqual([['試験の雛形809', true], ['試験の選ぶだけ819', false]]);
        expect(P.calls.getConfig1).toContain('"k":1');
        expect(P.calls.readBack, 'writePluginFile→readPluginFile').toBe('こんにちは809');
        expect(store.get(`plugins/${PROBE}/data/rt.txt`), '書いた先は plugins/<id>/data/').toBe('こんにちは809');
        expect(P.calls.readMissing, '無いファイルは null').toBeNull();
        // D1 (#809 で契約を変えた): 読めない (500) は例外＝無い時 (null) と見分けられる
        expect(P.calls.readFail, 'D1: 500 の時の readPluginFile は例外').toMatch(/^throw: /);
        // CSS
        expect(await page.evaluate(() => getComputedStyle(document.body).getPropertyValue('--probe809').trim())).toBe('1');
        expect(await page.evaluate(() => getComputedStyle(document.body).getPropertyValue('--probe809gone').trim())).toBe('');
        // ボタン (1280幅)
        const btn = page.getByRole('button', { name: '試験ボタン', exact: true });
        await expect(btn).toBeVisible();
        await expect(page.getByRole('button', { name: '消すボタン809' })).toHaveCount(0);
        await btn.click();
        expect((await probe(page)).btnClicks).toBe(1);
        // ⌘K パレット
        await openCommandPalette(page);
        await page.locator('#cmdk-input').fill('試験コマンド809');
        await expect(page.locator('#cmdk-results')).toContainText('試験コマンド809');
        await page.locator('#cmdk-input').fill('消すコマンド809');
        await expect(page.locator('#cmdk-results')).not.toContainText('消すコマンド809');
        await page.keyboard.press('Escape');
        // 本の詳細の節 (ctx.bookshelf)
        await page.evaluate(() => { location.hash = '#book/B0PS000001'; });
        await expect(page.locator('#book-detail-pane .probe-sec-body')).toContainText('B0PS000001');
        await expect(page.locator('#book-detail-pane .probe-sec-gone')).toHaveCount(0);
        expect((await probe(page)).secCtx.hasShelf, 'render の第3引数 ctx に bookshelf がある').toBe(true);
        // ui:book-detail-rendered / ui:book-modal-opened は本の詳細を開いた時
        const evs = await evNames(page);
        expect(evs).toContain('ui:book-detail-rendered');
        expect(evs).toContain('ui:book-modal-opened');
        // ホームのウィジェット (追加の一覧に出る)
        await page.evaluate(() => { location.hash = '#'; });
        await page.evaluate(() => window.bookshelf.dashboard._openWidgetPicker());
        await expect(page.locator('#widget-picker-overlay .widget-picker-item', { hasText: '試験ウィジェット809' })).toHaveCount(1);
    });

    test('390幅: addUIButton のボタンがどこかに見える', async ({ page }) => {
        await page.setViewportSize({ width: 390, height: 844 });
        await boot(page, { plugins: { [PROBE]: { 'manifest.json': manifest(), 'index.js': PROBE_JS } } });
        await expect.poll(async () => (await probe(page))?.ready).toBe(true);
        const btn = page.getByRole('button', { name: '試験ボタン', exact: true });
        const visibleNow = await btn.isVisible();
        if (!visibleNow) {
            const drawer = page.locator('[data-mobile-nav="shelves"]');
            if (await drawer.isVisible()) await drawer.click();
        }
        test.info().annotations.push({ type: 'where', description: visibleNow ? '最初から見える' : '引き出しの中' });
        await expect(btn).toBeVisible();
    });

    test('イベント: 短文メモの入力で note:updated・本棚を切り替えて ui:books-rendered・book:updated は発火しない', async ({ page }) => {
        await boot(page, { plugins: { [PROBE]: { 'manifest.json': manifest(), 'index.js': PROBE_JS } }, files: SHELVES });
        await expect.poll(async () => (await probe(page))?.ready).toBe(true);
        await page.evaluate(() => { const s = window.__probe809.api.getBookshelfBySlug('manga'); window.bookshelf.switchBookshelf(s.internalId || s.id); });
        await expect.poll(() => evNames(page)).toContain('ui:books-rendered');
        await page.evaluate(() => { location.hash = '#book/B0PS000001'; });
        const ta = page.locator('#book-detail-pane textarea.bd-textarea[data-scope="all"]');
        await ta.fill('試験のメモ809');
        await ta.blur();
        await expect.poll(() => evNames(page), { timeout: 10_000 }).toContain('note:updated');
        const all = await evNames(page);
        test.info().annotations.push({ type: 'events', description: [...new Set(all)].join(',') });
        expect(all, 'F2: book:updated は発火しない (予約)').not.toContain('book:updated');
    });

    test('イベント (step3): 本棚の作成・変更・削除、除外と取り消し、JSON の書き出しで、それぞれのイベントが出る', async ({ page }) => {
        // コアの入口 (左ナビの「本棚を追加」と同じ showBookshelfForm・deleteBookshelf・excludeBook・unexcludeBook・exportUnifiedData) を呼ぶ。
        // 確認の箱 (.cfm-ok) は人の操作で押す。
        await boot(page, { plugins: { [PROBE]: { 'manifest.json': manifest(), 'index.js': PROBE_JS } }, files: SHELVES });
        await expect.poll(async () => (await probe(page))?.ready).toBe(true);
        const bootEvents = [...new Set(await evNames(page))];
        test.info().annotations.push({ type: 'boot-events', description: bootEvents.join(',') });
        const okIfAsked = async () => { const ok = page.locator('.cfm-ok'); await ok.waitFor({ state: 'visible', timeout: 8000 }); await ok.click(); await ok.waitFor({ state: 'hidden', timeout: 8000 }); };
        // 作成
        await page.evaluate(() => window.bookshelf.showBookshelfForm());
        await page.locator('#bookshelf-name').fill('試験の本棚809');
        await leaveShelves(page);
        await expect.poll(() => evNames(page)).toContain('bookshelf:created');
        const created = (await probe(page)).events.find((e) => e.ev === 'bookshelf:created').payload.meta;
        // 本棚は「新しい本棚」という名前でその場で作られ、打った名前は変更として届く (イシュー#1114)
        expect(created.name).toBe('新しい本棚');
        await expect.poll(async () => (await probe(page)).events.filter((e) => e.ev === 'bookshelf:updated').map((e) => [e.payload.prev.name, e.payload.meta.name])).toEqual([['新しい本棚', '試験の本棚809']]);
        const slug = created.slug || created.id;
        // 変更
        await page.evaluate((slug) => window.bookshelf.showBookshelfForm(window.bookshelf.bookshelfManager.getBySlug(slug)), slug);
        await page.locator('#bookshelf-name').fill('試験の本棚809改');
        await leaveShelves(page);
        await expect.poll(async () => (await probe(page)).events.filter((e) => e.ev === 'bookshelf:updated').map((e) => e.payload.meta.name)).toEqual(['試験の本棚809', '試験の本棚809改']);
        // 削除
        const del = page.evaluate((sl) => window.bookshelf.deleteBookshelf(sl), slug);
        await okIfAsked();
        await del;
        await expect.poll(() => evNames(page)).toContain('bookshelf:removed');
        // 除外と取り消し
        const ex = page.evaluate(() => window.bookshelf.excludeBook('B0PS000005'));
        await okIfAsked();
        await ex;
        await expect.poll(() => (probe(page)).then((p) => p.events.filter((e) => e.ev === 'book:removed').map((e) => e.payload))).toContainEqual({ asin: 'B0PS000005', reason: 'excluded' });
        await page.evaluate(() => window.bookshelf.unexcludeBook('B0PS000005'));
        await expect.poll(() => (probe(page)).then((p) => p.events.filter((e) => e.ev === 'book:added').map((e) => e.payload.reason))).toContain('unexcluded');
        // JSON の書き出し (export:before → 変換 → export:after)
        await page.evaluate(() => { try { window.bookshelf.exportUnifiedData(); } catch (e) { window.__e809x = e.message; } });
        await expect.poll(() => evNames(page)).toContain('export:after');
        const names = await evNames(page);
        expect(names.indexOf('export:before')).toBeGreaterThan(-1);
        expect(names.indexOf('export:before')).toBeLessThan(names.indexOf('export:after'));
        expect((await probe(page)).exportTransformed, 'registerExportTransform は書き出しで呼ばれる').toBeGreaterThan(0);
        test.info().annotations.push({ type: 'events-step3', description: [...new Set(names)].join(',') });
    });
    test('メソッドの残り (step3): off・updateNote・openBookshelf・refreshUI', async ({ page }) => {
        const { store } = await boot(page, { plugins: { [PROBE]: { 'manifest.json': manifest(), 'index.js': PROBE_JS } }, files: SHELVES });
        await expect.poll(async () => (await probe(page))?.ready).toBe(true);
        const r = await page.evaluate(async () => {
            const api = window.__probe809.api;
            const out = { offCalls: 0, onCalls: 0 };
            const h = () => { out.offCalls++; };
            api.on('note:updated', h);
            api.off('note:updated', h);
            api.on('note:updated', () => { out.onCalls++; });
            await api.updateNote('B0PS000002', { memo: '試験の更新809' });
            out.memo = (api.getNote('B0PS000002') || {}).memo;
            const before = window.__probe809.events.filter((e) => e.ev === 'ui:books-rendered').length;
            api.openBookshelf('manga');
            await new Promise((res) => setTimeout(res, 300));
            out.current = (api.getCurrentBookshelf() || {}).slug || (api.getCurrentBookshelf() || {}).id || null;
            api.refreshUI();
            await new Promise((res) => setTimeout(res, 300));
            out.renderedDelta = window.__probe809.events.filter((e) => e.ev === 'ui:books-rendered').length - before;
            return out;
        });
        expect(r.offCalls, 'off した handler は呼ばれない').toBe(0);
        expect(r.onCalls, 'on の handler は呼ばれる').toBeGreaterThan(0);
        expect(r.memo).toBe('試験の更新809');
        await expect.poll(() => String(store.get('private/notes.json') || ''), { timeout: 10_000 }).toContain('試験の更新809');
        expect(r.current, 'openBookshelf で本棚が開く').toBe('manga');
        expect(r.renderedDelta, 'openBookshelf と refreshUI で本一覧が描かれる').toBeGreaterThan(0);
    });
    test('openOverlay: ×・Esc・枠外で閉じ、onRequestClose が false なら閉じない／openBook で本の詳細が開く', async ({ page }) => {
        await boot(page, { plugins: { [PROBE]: { 'manifest.json': manifest(), 'index.js': PROBE_JS } } });
        await expect.poll(async () => (await probe(page))?.ready).toBe(true);
        const ov = page.locator('#plugin-overlay-probe-809');
        const open = (block) => page.evaluate((b) => { window.__ovReq = []; window.__probe809.api.openOverlay({ title: '試験の面809', content: '中身809', onRequestClose: (r) => { window.__ovReq.push(r); return b ? false : undefined; } }); }, block);
        await open(false); await expect(ov).toBeVisible();
        await ov.locator('.modal-close').click(); await expect(ov).toHaveCount(0);
        await open(false); await expect(ov).toBeVisible();
        await page.keyboard.press('Escape'); await expect(ov).toHaveCount(0);
        await open(false); await expect(ov).toBeVisible();
        await page.mouse.click(5, 400); await expect(ov).toHaveCount(0);
        await open(true); await expect(ov).toBeVisible();
        await page.keyboard.press('Escape'); await page.waitForTimeout(300);
        await expect(ov, 'onRequestClose が false なら閉じない').toBeVisible();
        test.info().annotations.push({ type: 'reasons', description: JSON.stringify(await page.evaluate(() => window.__ovReq)) });
        await page.evaluate(() => window.overlays.close('plugin-overlay-probe-809', { reason: 'program' }));
        await page.evaluate(() => window.__probe809.api.openBook('B0PS000004'));
        await expect(page.locator('#book-detail-pane')).toContainText('別の本');
        const evs = await evNames(page);
        test.info().annotations.push({ type: 'events-all', description: [...new Set(evs)].join(',') });
    });

    test('公開の差し込み: publish.json の footerNote が、push した記事の HTML に esc されて出る', async ({ page }) => {
        const note = '試験の注記 <b>809</b> & "引用"';
        const { published } = await boot(page, {
            plugins: { [PROBE]: { 'manifest.json': manifest(), 'index.js': PROBE_JS, 'data/publish.json': JSON.stringify({ footerNote: note }) } },
            // 公開名義 (イシュー#904: 名前が空だと公開が止まる)
            files: { 'private/settings.json': JSON.stringify({ publicDisplayName: PUB_NAME }) }
        });
        await publishOne(page, published);
        const files = published[published.length - 1].files || [];
        const html = files.filter((f) => /\.html$/.test(f.path || ''));
        test.info().annotations.push({ type: 'paths', description: html.map((f) => f.path).join(',') });
        const esc = '試験の注記 &lt;b&gt;809&lt;/b&gt; &amp; &quot;引用&quot;';
        const withNote = html.filter((f) => String(f.content || f.data || '').includes(`<p class="pub-plugin-note">${esc}</p>`));
        // 送るのは記事のページだけ＝一覧のページ (直下の index.html) はハブが組むので、注記は記事にだけ出る (イシュー#966)
        expect(html.map((f) => f.path.replace(/^[0-9A-Za-z]{10}\//, '<id>/')), '送った HTML').toEqual(['<id>/index.html']);
        expect(withNote.length, '注記の出た HTML の数').toBe(1);
        expect(html.some((f) => String(f.content || f.data || '').includes('<b>809</b>')), 'esc されずに出た所が無い').toBe(false);
    });

    test('公開の差し込み: disabledPlugins に入れたプラグインの footerNote は出ない', async ({ page }) => {
        const { published, store } = await boot(page, {
            plugins: { [PROBE]: { 'manifest.json': manifest(), 'index.js': PROBE_JS, 'data/publish.json': JSON.stringify({ footerNote: '無効の注記809' }) } },
            files: { 'private/settings.json': JSON.stringify({ disabledPlugins: [PROBE], publicDisplayName: PUB_NAME }) },
            expectMissing: [PROBE]
        });
        expect(store.has(`plugins/${PROBE}/index.js`)).toBe(true);
        await publishOne(page, published);
        const files = published[published.length - 1].files || [];
        const hit = files.filter((f) => String(f.content || f.data || '').includes('無効の注記809')).map((f) => f.path);
        expect(hit, '無効のプラグインの注記が出た HTML').toEqual([]);
    });

    test('(b) F16: 標準プラグインの manifest.json だけ読めない時、起動の種が在る index.js を配布の版で上書きするか', async ({ page }) => {
        const edited = '// 利用者が直した index.js (809)\nexport function activate() {}\n';
        const logs = [];
        page.on('console', (m) => { if (/plugin|プラグイン|manifest/i.test(m.text())) logs.push(m.type() + ': ' + m.text().slice(0, 160)); });
        const { store, writes } = await boot(page, {
            plugins: { 'author-grouping': { 'manifest.json': JSON.stringify({ id: 'author-grouping', name: 'x', version: '0.2.0', publishable: true, files: ['index.js'] }), 'index.js': edited } },
            failGet: (p) => p === 'plugins/author-grouping/manifest.json',
            skipLoadedCheck: true
        });
        // 起動の後半 (種・読込) が落ち着くまで (読込が1つでも出るか 15秒)
        await expect.poll(() => loadedPluginIds(page), { timeout: 15_000 }).not.toEqual([]).catch(() => {});
        const loaded = await loadedPluginIds(page);
        const errs = await page.evaluate(() => (window.__e809 || []));
        test.info().annotations.push({ type: 'F16-loaded', description: JSON.stringify(loaded) + ' writes=' + JSON.stringify(writes.map((w) => w.path)) + ' ' + JSON.stringify(errs) + ' logs=' + JSON.stringify(logs.slice(0, 8)) });
        const overwritten = writes.some((w) => w.path === 'plugins/author-grouping/index.js');
        test.info().annotations.push({ type: 'F16', description: overwritten ? '上書きした' : '上書きしない' });
        expect(store.get('plugins/author-grouping/index.js'), 'F16: 利用者が直した index.js は残る').toBe(edited);
        expect(writes.some((w) => w.path.startsWith('plugins/author-grouping/')), 'F16: 読めない id には何も書かない').toBe(false);
        expect(loaded, 'F16: ほかの標準は読み込まれる (1つの失敗で残りが巻き添えにならない)').toContain('dark-theme');
    });
    test('(b) F16 の2: 標準プラグインの manifest.json が壊れた JSON の時、起動の種が在る index.js を配布の版で上書きするか', async ({ page }) => {
        const edited = '// 利用者が直した index.js (809-2)\nexport function activate() {}\n';
        const { store, writes } = await boot(page, {
            plugins: { 'author-grouping': { 'manifest.json': '{ "id": "author-grouping", 壊れた', 'index.js': edited } },
            skipLoadedCheck: true
        });
        await expect.poll(() => loadedPluginIds(page), { timeout: 15_000 }).not.toEqual([]).catch(() => {});
        const overwritten = writes.some((w) => w.path === 'plugins/author-grouping/index.js');
        test.info().annotations.push({ type: 'F16-2', description: (overwritten ? '上書きした' : '上書きしない') + ' loaded=' + JSON.stringify(await loadedPluginIds(page)) });
        expect(store.get('plugins/author-grouping/index.js'), 'F16: 利用者が直した index.js は残る').toBe(edited);
        expect(writes.some((w) => w.path.startsWith('plugins/author-grouping/')), 'F16: 読めない id には何も書かない').toBe(false);
        expect(await loadedPluginIds(page), 'F16: ほかの標準は読み込まれる').toContain('dark-theme');
    });
});

// 記事を1本 (本棚ブロックに本1冊) 作って公開する。型は tests/e2e/char/publish-hub.spec.js の publishNewArticle
async function publishOne(page, published) {
    await page.locator('#sidebar-publish').click();
    await expect(page.locator('#art-new')).toBeVisible();
    await page.click('#art-new');
    await expect(page.locator('#art-edit-view')).toBeVisible();
    await fillArtTitle(page, '試験の記事809');
    await addBlock(page, 'shelf', 'last');
    const narrow = (page.viewportSize()?.width ?? 0) <= 900;
    if (narrow) await openArtSheet(page);
    await page.locator('#art-drawer-list .art-drawer-item').first().click();
    if ((page.viewportSize()?.width ?? 0) > 900 || narrow) await closeArtSheet(page);
    const done = page.locator('#art-fs-done');
    if (await done.isVisible()) await done.click();
    await enterArtEdit(page);
    await page.click('#art-publish-header');
    await expect(page.locator('#art-pub-go')).toBeEnabled();
    await page.click('#art-pub-go');
    // 無料プランの初回公開の同意 (出るまで少し掛かる)
    const ok = page.locator('.cfm-overlay .cfm-ok');
    await ok.waitFor({ state: 'visible', timeout: 8000 }).then(() => ok.click()).catch(() => {});
    await expect.poll(() => published.length, { timeout: 15_000 }).toBeGreaterThan(0);
}
