// イシュー#1213: 暗い配色の人が開いた時に、明るい画面を1コマも出さない。逆に、明るい配色の人・切った人・外した人・別のアカウントの人に、暗い画面を残さない。
// 数え方: 画面を描くたびに body の地の色を控え、明るいコマと暗いコマを数える (読み直すたびに0から)。
// 配色はプラグイン (dark-theme) の物で、起動の後半に読み終わる。前に当たっていた形を端末に控え (LOOK_KEY)、最初に描く前に当てる。控えは保存先へ送らない。
// 端末のフォルダは Chrome・Edge だけの機能なので、webkit では飛ばす。
import { test, expect } from './helpers/test-base.js';
import { STORES, STORE_LABEL, createHomeStore, openHome, reopen, startupDone, savedHome } from './helpers/home-stores.js';
import { openSettingsByClick, pluginRow } from './helpers/settings.js';
import { createHubStateForTest, seedHubDataForTest } from './helpers/gate-hub.js';

test.use({ actionTimeout: 10_000 });
const LOOK_KEY = 'bookshelf_bootLook_v1';
const DARK = 'rgb(21, 23, 28)';
const LIGHT = 'rgb(244, 245, 247)';
const HOME = { widgets: [{ id: 'recent-books', span: 9, spanMobile: 'full' }, { id: 'counter-total', span: 3, spanMobile: 'half' }, { id: 'heading', span: 12, config: { text: '今日の棚' } }] };
const note = (name, v) => console.log(`BOOT1213 ${test.info().project.name} ${test.info().title} | ${name} ${JSON.stringify(v)}`);
const skipNoFolder = (kind, browserName) => test.skip(kind === 'local' && browserName === 'webkit', '端末のフォルダは Chrome・Edge だけの機能 (WebKit には無い)');

/** ページを開くたびに、画面を描いた時の body の地の色を順に控える。dark は「暗い」と数える色 */
const watch = (page) => page.addInitScript(() => {
    const f = window.__look1213 = [];
    const tick = () => {
        if (document.body) {
            const c = getComputedStyle(document.body).backgroundColor, last = f.at(-1);
            if (last && last.c === c) last.n++; else f.push({ c, n: 1, ms: Math.round(performance.now()) });
        }
        requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
});
async function frames(page, name, dark = DARK) {
    await page.waitForTimeout(300);
    const runs = await page.evaluate(() => window.__look1213);
    const sum = (f) => runs.filter(f).reduce((a, r) => a + r.n, 0);
    const r = { 明るい: sum((x) => x.c !== dark), 暗い: sum((x) => x.c === dark), 終わり: runs.at(-1).c === dark ? '暗い' : '明るい' };
    note(name, { ...r, 順: runs.map((x) => `${x.c === dark ? '暗' : '明'}${x.n}@${x.ms}`).join(' ') });
    return r;
}
const bodyBg = (page) => page.evaluate(() => getComputedStyle(document.body).backgroundColor);
const look = (page) => page.evaluate((k) => localStorage.getItem(k), LOOK_KEY);
/** 控えが在る所から始める (無いと「暗いまま残らない」の試験が、何も見ずに通る) */
const hasLook = (page) => expect.configure({ soft: true }).poll(() => look(page), { message: '端末の控え' }).not.toBeNull();
/** 左の列の「ダークテーマ」を押す (スマホは引き出しの中。開け閉めは見る事ではないので、ボタンの click だけを起こす) */
async function toggle(page, want) {
    await page.locator('[data-header-item="plugin:dark-theme-toggle-btn"] .plugin-ui-button').first().evaluate((b) => b.click());
    await expect.poll(() => bodyBg(page)).toBe(want);
}
/** 保存先 kind の人が1度開いて、暗い配色にした所 */
async function darkPerson(page, kind = 'hub', opts = { home: HOME }) {
    await watch(page);
    const store = createHomeStore(kind, opts);
    await openHome(page, store);
    await toggle(page, DARK);
    await hasLook(page);
    return store;
}
const sameHome = async (store, home = HOME) => expect(JSON.stringify(await savedHome(store)), '保存した home').toBe(JSON.stringify(home));
const putHub = (store, path, data) => { store.state.seq += 1; store.state.files.set(path, { content: typeof data === 'string' ? data : JSON.stringify(data), etag: `"v${store.state.seq}"` }); };
const readHub = (store, path) => { const f = store.state.files.get(path); return f ? JSON.parse(f.content) : {}; };
const isHub = (u) => u.hostname === 'mockhub.test';
const isPluginBody = (id) => (u) => isHub(u) && decodeURIComponent(u.href).includes(`plugins/${id}/index.js`);

// 試験用の見た目のプラグイン (公式の dark-theme は画面から削除できないため)。wait が在れば、CSS を付ける前にその時間だけ待つ
const SEPIA = 'rgb(60, 40, 20)';
const sepia = ({ color = SEPIA, version = '0.0.1', wait = 0 } = {}) => ({
    'plugins/sepia-1213/manifest.json': { id: 'sepia-1213', name: '試しの配色', version, description: '試し', icon: 'box', publishable: false, categories: ['theme'], files: ['index.js'], dependencies: [] },
    'plugins/sepia-1213/index.js': `export async function activate(api) {
        ${wait ? `await new Promise((ok) => setTimeout(ok, ${wait}));` : ''}
        api.injectCSS('sepia', 'body.plugin-sepia-1213 { --bg: ${color}; background: ${color}; }');
        document.body.classList.add('plugin-sepia-1213');
        return () => document.body.classList.remove('plugin-sepia-1213');
    }`,
});
async function sepiaPerson(page, opts) {
    await watch(page);
    const store = createHomeStore('hub', { home: HOME });
    for (const [p, d] of Object.entries(sepia(opts))) putHub(store, p, d);
    await openHome(page, store);
    await expect.poll(() => bodyBg(page)).toBe(SEPIA);
    await hasLook(page);
    return store;
}

for (const W of [{ width: 390, height: 844 }, { width: 1280, height: 900 }]) {
    test.describe(`開いた時の配色 ${W.width}`, () => {
        test.use({ viewport: W, hasTouch: W.width <= 900 });

        for (const kind of STORES) {
            test(`① 暗い人: 読み直しても明るいコマが0 (${STORE_LABEL[kind]})`, async ({ page, browserName }) => {
                skipNoFolder(kind, browserName);
                const store = await darkPerson(page, kind);
                await reopen(page);
                const two = await frames(page, '2回目');
                await reopen(page);
                const three = await frames(page, '3回目');
                await sameHome(store);
                expect(await store.read('private/main.json')).not.toHaveProperty('bootLook');
                expect([two.明るい, three.明るい]).toEqual([0, 0]);
                expect(three.終わり).toBe('暗い');
            });
            test(`② 明るい人: 控えを作らず、暗いコマが0 (${STORE_LABEL[kind]})`, async ({ page, browserName }) => {
                skipNoFolder(kind, browserName);
                await watch(page);
                const store = createHomeStore(kind, { home: HOME });
                await openHome(page, store);
                await reopen(page);
                const r = await frames(page, '読み直し');
                expect(await look(page)).toBeNull();
                expect(r.暗い).toBe(0);
                await sameHome(store);
            });
        }

        // ===== 暗いまま残らない =====
        test('③ この端末で切り替えて明るく戻した: 読み直して暗いコマが0', async ({ page }) => {
            const store = await darkPerson(page);
            await reopen(page);
            await toggle(page, LIGHT);
            expect(await look(page)).toBeNull();
            await reopen(page);
            expect((await frames(page, '戻した後')).暗い).toBe(0);
            await sameHome(store);
        });
        test('③ この端末でプラグインを切った: 終わりが明るく、次は暗いコマが0', async ({ page }) => {
            const store = await darkPerson(page);
            await openSettingsByClick(page, 'plugins-section');
            await pluginRow(page, 'dark-theme').locator('input[type="checkbox"]').evaluate((b) => b.click());
            await expect.poll(() => bodyBg(page)).toBe(LIGHT);
            await expect.poll(async () => readHub(store, 'private/settings.json').disabledPlugins || []).toContain('dark-theme');
            expect(await look(page)).toBeNull();
            await page.goto('index.html');
            await startupDone(page);
            expect((await frames(page, '切った後')).暗い).toBe(0);
            await sameHome(store);
        });
        test('③ 別の端末でプラグインを切った: 終わりが明るく、次は暗いコマが0', async ({ page }) => {
            const store = await darkPerson(page);
            putHub(store, 'private/settings.json', { ...readHub(store, 'private/settings.json'), disabledPlugins: ['dark-theme'] });
            await reopen(page);
            expect((await frames(page, '切った直後の1回')).終わり).toBe('明るい');
            expect(await look(page)).toBeNull();
            await reopen(page);
            expect((await frames(page, '次')).暗い).toBe(0);
            await sameHome(store);
        });
        test('④ 画面からプラグインを削除した: その場で前の色に戻り、次も出ない', async ({ page }) => {
            const store = await sepiaPerson(page);
            await reopen(page);
            expect.soft((await frames(page, '削除する前の読み直し', SEPIA)).明るい).toBe(0);
            await openSettingsByClick(page, 'plugins-section');
            await pluginRow(page, 'sepia-1213').locator('.plugin-row-open').click();
            await page.locator('#plugin-page-body [data-act="delete"]').click();
            await page.locator('.cfm-overlay .cfm-ok').click();
            await expect.poll(() => bodyBg(page)).toBe(LIGHT);
            await expect.poll(() => store.state.files.has('plugins/sepia-1213/index.js')).toBe(false);
            expect(await look(page)).toBeNull();
            await page.goto('index.html');
            await startupDone(page);
            expect((await frames(page, '削除した後', SEPIA)).暗い).toBe(0);
            await sameHome(store);
        });
        test('⑤ 配色のプラグインが読めない (500): 終わりが明るい。次に読めた時は最初から暗い', async ({ page }) => {
            const store = await darkPerson(page);
            const body = isPluginBody('dark-theme'), bad = (r) => r.fulfill({ status: 500, body: '' });
            await page.route(body, bad);
            await reopen(page);
            expect((await frames(page, '500')).終わり).toBe('明るい');
            await page.unroute(body, bad);
            await reopen(page);
            const r = await frames(page, '次に読めた時');
            await sameHome(store);
            expect([r.明るい, r.終わり]).toEqual([0, '暗い']);
        });
        test('⑤ 電波が無い: 終わりが明るい。次につながった時は最初から暗い', async ({ page }) => {
            const store = await darkPerson(page);
            const off = (r) => r.abort();
            await page.route(isHub, off);
            await page.reload();
            await expect(page.locator('#dashboard-grid .dashboard-widget').first()).toBeVisible();
            await expect.poll(() => bodyBg(page), { timeout: 35_000 }).toBe(LIGHT);
            await frames(page, '電波なし');
            await page.unroute(isHub, off);
            await reopen(page);
            const r = await frames(page, '次につながった時');
            await sameHome(store);
            expect([r.明るい, r.終わり]).toEqual([0, '暗い']);
        });

        // ===== 別のアカウント =====
        // 保存先の設定 (端末の bookshelf_sync) を次の人の物に替えて開く。次の人のデータは別の模擬のアカウント
        async function nextPerson(page, disabled) {
            const other = createHubStateForTest({ uid: 'uid-next-1213', siteId: 's-next-1213', key: 'hk_next_1213', email: 'next@example.com' });
            seedHubDataForTest(other);
            const store = { kind: 'hub', state: other, read: async (p) => JSON.parse(other.files.get(p)?.content || 'null') };
            putHub(store, 'private/main.json', { enabledPlugins: [], appliedPlugins: [], bookshelves: ['fixall001'], defaultSort: 'addedDate-desc', home: HOME });
            if (disabled) putHub(store, 'private/settings.json', { ...readHub(store, 'private/settings.json'), disabledPlugins: ['dark-theme'] });
            return store;
        }
        // アプリが保存先を書く口 (SyncConfigManager.save) を通す = ログインし直した時と同じ道
        const moveTo = (page, s) => page.evaluate((h) => { const c = SyncConfigManager.load(); SyncConfigManager.save({ ...c, hub: { ...c.hub, ...h } }); }, { key: s.key, uid: s.uid, siteId: s.siteId, email: s.email });
        async function swap(page, store, next) {
            // 模擬のハブの中身を、次の人の物に替える (同じ宛先・同じ route のまま)
            store.state.key = next.state.key; store.state.uid = next.state.uid; store.state.siteId = next.state.siteId; store.state.email = next.state.email; store.state.files = next.state.files;
        }
        test('⑥ 別のアカウント (配色のプラグインを切っている人) に替わると、暗いコマが0', async ({ page }) => {
            const store = await darkPerson(page);
            const next = await nextPerson(page, true);
            await swap(page, store, next);
            await moveTo(page, next.state);
            await reopen(page);
            const r = await frames(page, '次の人');
            expect([r.暗い, r.終わり]).toEqual([0, '明るい']);
            expect(await look(page)).toBeNull();
            await sameHome(store);
        });
        test('⑥ 別のアカウント (切っていない人) は今と同じ: 明るく始まり、読み終えると暗くなる', async ({ page }) => {
            const store = await darkPerson(page);
            const next = await nextPerson(page, false);
            await swap(page, store, next);
            await moveTo(page, next.state);
            await reopen(page);
            const r = await frames(page, '次の人');
            expect(r.明るい).toBeGreaterThan(0);
            expect(r.終わり).toBe('暗い');
            await sameHome(store);
        });
        test('⑥ 別のタブで保存先を替えた後に、このタブを読み直しても、暗いコマが0', async ({ page }) => {
            const store = await darkPerson(page);
            await reopen(page);
            const tab = await page.context().newPage();
            await store.mock(tab);
            await tab.goto('index.html');
            await startupDone(tab);
            const next = await nextPerson(page, true);
            await swap(page, store, next);
            await moveTo(tab, next.state);
            await tab.close();
            await reopen(page);
            const r = await frames(page, 'このタブ');
            expect([r.暗い, r.終わり]).toEqual([0, '明るい']);
            await sameHome(store);
        });

        // ===== 起動の途中に出る箱 =====
        test('⑦ 起動の途中に出る、保存先とこの端末のどちらを使うかの箱が暗い', async ({ page }) => {
            const store = await darkPerson(page);
            // この端末に送っていない変更が在り、保存先も別の端末で変わった時に出る
            await page.evaluate(() => localStorage.setItem('virtualBookshelf_pendingSync', '1'));
            const lib = readHub(store, 'private/library.json');
            putHub(store, 'private/library.json', { ...lib, exportDate: '2027-01-01T00:00:00.000Z', books: [...lib.books, { ...lib.books[0], asin: 'B0OTHER001', title: '別の端末で足した本' }] });
            await page.reload();
            const box = page.locator('#load-conflict-dialog');
            await expect(box).toBeVisible({ timeout: 20_000 });
            const bg = await box.evaluate((e) => { const p = e.matches('.cfm-box') ? e : (e.querySelector('.cfm-box') || e); return getComputedStyle(p).backgroundColor; });
            note('箱の地の色', bg);
            expect(bg).toBe('rgb(29, 32, 38)');
        });

        // ===== 渡し方と更新 =====
        test('先に待ってから色を付けるプラグインでも、読み直しで明るいコマが0', async ({ page }) => {
            const store = await sepiaPerson(page, { wait: 200 });
            await reopen(page);
            await expect.poll(() => bodyBg(page)).toBe(SEPIA);
            const r = await frames(page, '読み直し', SEPIA);
            await sameHome(store);
            expect(r.明るい).toBe(0);
        });
        test('プラグインの新しい版で色が変わると、終わりが新しい色になり、次は最初から新しい色', async ({ page }) => {
            const store = await sepiaPerson(page);
            await reopen(page);
            const NEW = 'rgb(20, 60, 40)';
            for (const [p, d] of Object.entries(sepia({ color: NEW, version: '0.0.2' }))) putHub(store, p, d);
            await reopen(page);
            await expect.poll(() => bodyBg(page)).toBe(NEW);
            await frames(page, '更新の直後', NEW);
            await reopen(page);
            expect((await frames(page, '次', NEW)).明るい).toBe(0);
            await sameHome(store);
        });
    });
}
