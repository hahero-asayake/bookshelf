// イシュー#1205: 標準機能を読み終えてから出るウィジェット (年間読書目標・ピン留めメモ) の場所を、前に開いた時の高さで先に取る。
// 下のウィジェットの上端が、開いてから1度も動かない事と、読めなかった・外した・切った時に空の枠が残らない事を見る。
// 枠は [data-home-reserve] (aria-hidden・字なし)。控えは端末の localStorage だけで、保存先の home には書かない。
import { test, expect } from './helpers/test-base.js';
import { STORES, STORE_LABEL, createHomeStore, openHome, reopen, startupDone, savedHome, shownIds, removeWidget, pressUndo } from './helpers/home-stores.js';
import { installReloadPermissionPrompt } from './helpers/storage-fakes.js';
import { pickAndPlace, resizeByCorner, undoToasts } from './helpers/home-ops.js';

test.use({ actionTimeout: 10_000 });
const WIDTHS = [{ name: '390', width: 390, height: 844 }, { name: '1280', width: 1280, height: 900 }];
const FULL = ['recent-books', 'today-pick', 'year-goal', 'pinned-memo', 'reading-stats', 'bookshelf-highlights'];
const LATE = ['year-goal', 'pinned-memo'];
const frames = (page) => page.locator('[data-home-reserve]');
const skipNoFolder = (kind, browserName) => test.skip(kind === 'local' && browserName === 'webkit', '端末のフォルダは Chrome・Edge だけの機能 (WebKit には無い)');
const isPlugin = (u) => u.hostname === 'mockhub.test' && decodeURIComponent(u.href).includes('plugins/');

// 表紙の絵は決まった1枚を返す。絵が取れないと代わりの形に替わり、「最近追加した本」の高さが約7px変わる (場所取りとは別の動き) ため
const COVER = '<svg xmlns="http://www.w3.org/2000/svg" width="200" height="300"><rect width="200" height="300" fill="#8899aa"/></svg>';

/** ページを開くたびに、どのウィジェットの上端がどれだけ動いたかと、空の枠が見えた事を、画面を描くたびに控える (1188 の late.mjs と同じ測り方) */
async function watch(page) {
    await page.route((u) => /(media-amazon|images-amazon|ssl-images)/.test(u.hostname), (r) => r.fulfill({ contentType: 'image/svg+xml', body: COVER }));
    await page.addInitScript(() => {
        const s = window.__late1205 = { tops: {}, frames: 0, loading: {} };
        const look = () => {
            const grid = document.getElementById('dashboard-grid');
            const cover = document.getElementById('loading');
            const covered = !!cover && getComputedStyle(cover).display !== 'none';
            document.querySelectorAll('#dashboard-grid .dashboard-widget').forEach((e) => {
                const id = e.dataset.widgetId.split('#')[0], t = Math.round(e.getBoundingClientRect().top - grid.getBoundingClientRect().top);   // 格子の上端から測る (上の状態の帯の出入りを混ぜない)
                const a = (s.tops[id] ||= []);
                if (a.at(-1) !== t) { a.push(t); if (covered) s.loading[id] = a.length; }
            });
            if (document.querySelector('[data-home-reserve]')) s.frames++;
            requestAnimationFrame(look);
        };
        requestAnimationFrame(look);
    });
}
/** 下のウィジェットの動いた量 (px)。visible は、読み込み中の覆いが外れた後に見えた分だけ */
const moved = async (page) => {
    await page.waitForTimeout(600);
    return page.evaluate(() => {
        const s = window.__late1205, span = (a) => (a.length ? Math.max(...a) - Math.min(...a) : 0), r = { frames: s.frames };
        for (const id of ['reading-stats', 'bookshelf-highlights']) { const a = s.tops[id] || []; r[id] = span(a); r[`${id}:見えた分`] = span(a.slice(Math.max(0, (s.loading[id] || 0) - 1))); }
        return r;
    });
};
const note = (name, v) => console.log(`LATE1205 ${test.info().project.name} ${name} ${JSON.stringify(v)}`);
const still = (m) => { expect(m['reading-stats']).toBeLessThanOrEqual(1); expect(m['bookshelf-highlights']).toBeLessThanOrEqual(1); };

for (const W of WIDTHS) {
    test.describe(`遅れて出るウィジェットの場所 ${W.name}`, () => {
        test.use({ viewport: { width: W.width, height: W.height }, hasTouch: W.width <= 900 });

        for (const kind of STORES) {
            test(`(1) 2回目・3回目に開いた時、下のウィジェットが動かない。開いただけでは home を保存しない (${STORE_LABEL[kind]})`, async ({ page, browserName }) => {
                skipNoFolder(kind, browserName);
                await watch(page);
                const store = createHomeStore(kind);
                await openHome(page, store);
                await expect.poll(() => shownIds(page)).toEqual(FULL);
                note(`${W.name} ${kind} 1回目`, await moved(page));
                await reopen(page);
                const two = await moved(page); note(`${W.name} ${kind} 2回目`, two);
                await reopen(page);
                const three = await moved(page); note(`${W.name} ${kind} 3回目`, three);
                expect(await savedHome(store)).toBeUndefined();
                await expect(frames(page)).toHaveCount(0);
                await expect.poll(() => shownIds(page)).toEqual(FULL);
                still(two); still(three);
            });
        }

        test('(2) 並びを変えた人も、2回目から動かない', async ({ page }) => {
            await watch(page);
            const home = { widgets: [{ id: 'recent-books', span: 9, spanMobile: 'full' }, { id: 'pinned-memo', span: 12, spanMobile: 'full', config: { memo: 'main' } }, { id: 'year-goal', span: 3, spanMobile: 'half' }, { id: 'counter-total', span: 3, spanMobile: 'half' }, { id: 'reading-stats', span: 12 }, { id: 'bookshelf-highlights', span: 12 }] };
            const store = createHomeStore('hub', { home });
            await openHome(page, store);
            await moved(page);
            await reopen(page);
            const m = await moved(page); note(`${W.name} 変えた人 2回目`, m);
            expect(JSON.stringify(await savedHome(store))).toBe(JSON.stringify(home));
            still(m);
        });
        test('(3) この端末で大きさを変えた後に開いても動かない', async ({ page }) => {
            await watch(page);
            const store = createHomeStore('hub');
            await openHome(page, store);
            await resizeByCorner(page, 'year-goal');   // 6列→3列・スマホは全幅→半分 (ピン留めメモは6列が一番小さい)
            await expect.poll(async () => (await savedHome(store))?.widgets?.length || 0).toBe(6);
            await moved(page);
            await reopen(page);
            const m = await moved(page); note(`${W.name} 大きさを変えた後`, m);
            still(m);
        });

        // ===== 空の枠が残らない =====
        // 開いて控えを作り、読む道を変えてから読み直す。seen = 読み直した後に枠が出るはずか
        async function prepared(page, opts) {
            await watch(page);
            const store = createHomeStore('hub', opts);
            await openHome(page, store);
            await expect.poll(() => shownIds(page)).toEqual(expect.arrayContaining(LATE));
            await moved(page);
            return store;
        }
        const end = async (page, name) => { await expect(frames(page)).toHaveCount(0, { timeout: 25_000 }); const m = await moved(page); note(`${W.name} ${name}`, m); return m; };
        const without = FULL.filter((id) => !LATE.includes(id));

        test('(4) 標準機能の index.js が 500 の時: 枠は出た後に消える。次に開いた時は枠を出さない', async ({ page }) => {
            await prepared(page);
            let release;
            const gate = new Promise((ok) => { release = ok; });   // 枠が出た所を見てから 500 を返す (すぐ返すと、混んだ機械では枠を描く前に消える)
            await page.route((u) => isPlugin(u) && decodeURIComponent(u.href).includes('index.js'), async (r) => { await gate; return r.fulfill({ status: 500, body: '' }); });
            await page.reload();
            await expect(frames(page)).toHaveCount(2);
            release();
            await end(page, '標準機能が500');
            await expect.poll(() => shownIds(page)).toEqual(without);
            await page.reload();
            expect((await end(page, '標準機能が500・次')).frames).toBe(0);
        });
        test('(5) 標準機能の返事が来ない時も、枠は残り続けない', async ({ page }) => {
            test.setTimeout(90_000);
            await prepared(page);
            await page.route((u) => isPlugin(u), () => {});   // 返事をしない
            await page.reload();
            await expect(page.locator('#dashboard-grid .dashboard-widget').first()).toBeVisible();
            const t0 = Date.now();
            await expect.soft(frames(page), '返事を待つ間は枠が出ている').not.toHaveCount(0, { timeout: 3000 });
            await expect(frames(page)).toHaveCount(0, { timeout: 40_000 });
            note(`${W.name} 返事が来ない`, { 枠が消えるまでms: Date.now() - t0, ...(await moved(page)) });
        });
        test('(6) 起動の読み込みが全部失敗した時、枠が残らない', async ({ page }) => {
            await prepared(page);
            await page.route((u) => u.hostname === 'mockhub.test', (r) => r.fulfill({ status: 500, body: '' }));
            await page.reload();
            await expect(page.locator('#dashboard-grid .dashboard-widget').first()).toBeVisible();
            await end(page, '起動の読み込みが全部失敗');
        });
        test('(7) 電波が無い時は枠を出さない', async ({ page }) => {
            await prepared(page);
            await page.addInitScript(() => Object.defineProperty(Navigator.prototype, 'onLine', { get: () => false }));
            await page.route((u) => u.hostname === 'mockhub.test', (r) => r.abort());
            await page.reload();
            await expect(page.locator('#dashboard-grid .dashboard-widget').first()).toBeVisible();
            expect((await end(page, '電波なし')).frames).toBe(0);
        });
        test('(8) 外した物の枠は出ない', async ({ page }) => {
            const store = await prepared(page);
            await removeWidget(page, 'pinned-memo');
            await removeWidget(page, 'year-goal');
            await expect.poll(async () => ((await savedHome(store))?.widgets || []).map((w) => w.id)).toEqual(without);
            await reopen(page);
            expect((await end(page, 'この端末で外した')).frames).toBe(0);
        });
        test('(9) 別の端末で外した時は、枠が残らず2つも出ない', async ({ page }) => {
            const store = await prepared(page);
            const main = JSON.parse(store.state.files.get('private/main.json').content);
            store.state.seq += 1;
            store.state.files.set('private/main.json', { content: JSON.stringify({ ...main, home: { widgets: [{ id: 'recent-books', span: 9, spanMobile: 'full' }, { id: 'today-pick', span: 3, spanMobile: 'full' }, { id: 'reading-stats', span: 12 }, { id: 'bookshelf-highlights', span: 12 }] } }), etag: `"v${store.state.seq}"` });
            await reopen(page);
            await end(page, '別の端末で外した');
            await expect.poll(() => shownIds(page)).toEqual(without);
        });
        test('(10) プラグインを切っている時は枠を出さない', async ({ page }) => {
            const store = await prepared(page);
            const f = store.state.files.get('private/settings.json');
            store.state.seq += 1;
            store.state.files.set('private/settings.json', { content: JSON.stringify({ ...(f ? JSON.parse(f.content) : {}), disabledPlugins: ['widget-pack'] }), etag: `"v${store.state.seq}"` });
            await reopen(page);                       // 別の端末で切った直後の1回 (枠が出てもよいが、残らない)
            await end(page, '別の端末で切った');
            await expect.poll(() => shownIds(page)).toEqual(without);
            await reopen(page);
            expect((await end(page, '切っている・次')).frames).toBe(0);
        });
        test('(11) 控えが壊れていても開け、枠が残らない', async ({ page }) => {
            await prepared(page);
            await page.evaluate(() => { for (const k of Object.keys(localStorage)) if (/reserve/i.test(k)) localStorage.setItem(k, '{"壊れた'); });
            await reopen(page);
            expect((await end(page, '壊れた控え')).frames).toBe(0);
            await expect.poll(() => shownIds(page)).toEqual(FULL);
        });
        test('(12) 枠が出ている間に動かしても、［元に戻す］で欄が無い形に戻り、読み終えると2つとも出る', async ({ page }) => {
            const store = await prepared(page);
            let release;
            const gate = new Promise((ok) => { release = ok; });
            await page.route(isPlugin, async (r) => { await gate; return r.fallback(); });
            await page.reload();
            await expect.poll(() => shownIds(page)).toEqual(without);
            await expect.soft(frames(page)).toHaveCount(2, { timeout: 3000 });
            await pickAndPlace(page, 'today-pick', 'recent-books');
            await expect.soft(undoToasts(page)).toHaveCount(1, { timeout: 3000 });
            if (await undoToasts(page).count()) await pressUndo(page);
            release();
            await startupDone(page);
            await expect.poll(() => shownIds(page)).toEqual(FULL);
            await expect(frames(page)).toHaveCount(0);
            await page.waitForTimeout(1500);
            expect(await savedHome(store)).toBeUndefined();
        });
    });
}

// ===== 別の保存先・フォルダの許し直し (幅によらない) =====
test.describe('遅れて出るウィジェットの場所 保存先', () => {
    test.use({ viewport: { width: 1280, height: 900 } });
    test('(13) 別のアカウントに替えた直後は、前の人の控えで枠を出さない', async ({ page }) => {
        await watch(page);
        await openHome(page, createHomeStore('hub'));
        await moved(page);
        await page.evaluate(() => { const c = JSON.parse(localStorage.getItem('bookshelf_sync')); c.hub = { ...c.hub, uid: 'another-person' }; localStorage.setItem('bookshelf_sync', JSON.stringify(c)); });
        await page.reload();
        await startupDone(page);
        const m = await moved(page); note('1280 別のアカウント', m);
        expect(m.frames).toBe(0);
        await expect(frames(page)).toHaveCount(0);
    });
    test('(14) 端末のフォルダの許し直しを待つ間、枠が残らない', async ({ page, browserName }) => {
        skipNoFolder('local', browserName);
        await watch(page);
        await openHome(page, createHomeStore('local'));
        await moved(page);
        const perm = await installReloadPermissionPrompt(page);
        await perm.promptOnNextReload();
        await page.reload();
        await expect(page.locator('#dashboard-grid .dashboard-widget').first()).toBeVisible();
        await expect(page.locator('.status-row.status-checking')).toHaveCount(0);
        await page.waitForTimeout(3000);
        await expect(frames(page)).toHaveCount(0);
        note('1280 フォルダの許し直し待ち', await moved(page));
    });
});
