// 本棚を消す・まとめて外す・まとめて除外、の後の［元に戻す］を、画面の操作で確かめるための口と、保存先3つ (模擬のハブ・模擬の GitHub・
// ブラウザの中の本物のフォルダ) で、送る前・途中・後を作る口 (イシュー#1220)。フォルダは chromium だけ。
import { expect } from './test-base.js';
import { createHomeStore, openHome } from './home-stores.js';
import { touchLocalFileForTest } from './gate-local.js';
import { prepareOtherDeviceForTest, closeOtherDeviceForTest } from './gate-device.js';
import { waitForHubStartupForTest } from './gate-hub.js';
import { waitForAppLoaded } from './app-misc.js';

export const SLOW = { timeout: 20_000 };
export const undo = (page) => page.locator('.toast').getByRole('button', { name: '元に戻す' });
/** まとめ保存は 0.8 秒後に始まる。「送る前」を見る試験では、window.__slowSave = true の間だけ4秒後にする (遅いブラウザでも、押すのが先になる) */
const slowSaveForTest = (page) => page.addInitScript(() => { const real = window.setTimeout; window.setTimeout = (f, ms, ...a) => real(f, ms === 800 && window.__slowSave ? 4_000 : ms, ...a); });
/** 知らせは6秒で消える。間に別の操作をする試験では、出したままにする (window.__keepToast = true の間だけ) */
export const keepToastForTest = (page) => page.addInitScript(() => { const real = window.setTimeout; window.setTimeout = (f, ms, ...a) => real(f, ms >= 5000 && ms <= 9000 && window.__keepToast ? 90_000 : ms, ...a); });

// ===== 画面の操作 =====
const pane = (page) => page.locator('#book-detail-pane');
export const memoBox = (page) => pane(page).locator('.note-textarea[data-scope="all"]');
export const star = (page, n) => pane(page).locator(`.star-rating .star[data-rating="${n}"]`).first().click();
export async function openDetail(page, asin) {
    await page.evaluate((a) => { const b = window.bookshelf; b.showBookDetail(b.books.find((x) => x.asin === a)); }, asin);
    await expect(pane(page).locator(`.star-rating[data-asin="${asin}"]`).first()).toBeVisible();
    await expect(memoBox(page)).toBeVisible();
}
export async function openShelf(page, slug) {
    await page.evaluate((s) => { location.hash = `#/bookshelf/${s}`; }, slug);
    await expect(page.locator('body')).toHaveClass(/app-view-bookshelf/);
    await expect(page.locator('#bookshelf .book-item').first()).toBeVisible();
}
async function confirm(page, look) {
    if (look) await look();
    await page.locator('.cfm-overlay .cfm-ok').last().click();
    await expect(page.locator('.cfm-overlay')).toHaveCount(0);
}
async function pick(page, slug, asins) {
    await openShelf(page, slug);
    await page.locator('#toggle-select-mode').click();
    for (const a of asins) await page.locator(`#bookshelf .book-item[data-asin="${a}"]`).click({ position: { x: 40, y: 60 } });
    await expect(page.locator('#bulk-count')).toHaveText(`${asins.length}冊を選択中`);
}
/** 3つの操作。本棚 slug の画面から行う。look = 確かめの箱が出ている間に見る物 */
export const shelfOps = (slug, asins) => ({
    本棚を消す: async (page, look) => {
        await openShelf(page, slug);
        await page.locator('#shelf-more').click();
        await page.locator('#shelf-more-menu [data-act="shelf-delete"]').click();
        await confirm(page, look);
    },
    まとめて外す: async (page, look) => {
        await pick(page, slug, asins);
        await page.locator('#bulk-remove-shelf').click();
        await confirm(page, look);
    },
    まとめて除外: async (page, look) => {
        await pick(page, slug, asins);
        const more = page.locator('#bulk-more');
        if (await more.isVisible()) { await more.click(); await page.locator('#bulk-more-menu [data-act="bulk-exclude"]').click(); } else await page.locator('#bulk-exclude').click();
        await confirm(page, look);
    },
});

// ===== 保存したファイル =====
const NOTES = 'private/notes.json';
export const DIR = 'home-stores';
/** 3つの操作で変わり得るファイルの全部。shelves = 見る本棚の slug。在るはずの無いファイルは null */
export async function saved(store, shelves, spare) {
    const json = async (p) => JSON.parse(await store.text(p).catch(() => null) || 'null');
    const { notes } = await json(NOTES);
    delete notes[spare]?.memoAt; // 試験の途中でひとことを書く本。書いた時刻だけは決まらない
    const files = {};
    for (const s of shelves) files[s] = await json(`private/bookshelves/${s}.json`);
    return {
        notes,
        exclusions: (await json('private/exclusions.json'))?.excludedASINs || [],
        library: (await json('private/library.json')).books.map((b) => [b.asin, b.title]),
        all: (await json('private/bookshelves/all.json')).books,
        一覧: (await json('private/bookshelves.json')).bookshelves,
        main: (await json('private/main.json')).bookshelves,
        ...files,
    };
}
export const pending = (page) => page.evaluate(() => localStorage.getItem('virtualBookshelf_pendingSync'));

/** 保存先 kind に files を置いて開き、アプリが書いた形にそろえてから返す。store.text(path) = ファイルの字 */
export async function startStore(page, kind, { files, spare, read }) {
    const store = createHomeStore(kind, { files });
    await keepToastForTest(page);
    await slowSaveForTest(page);
    await openHome(page, store);
    const mem = store.state?.files;
    store.text = kind === 'local' ? (p) => touchLocalFileForTest(page, 'read', p, null, DIR)
        : kind === 'hub' ? async (p) => mem.get(p)?.content ?? null
            : async (p) => { const v = await store.read(p); return v == null ? null : JSON.stringify(v); };
    // 見本の library.json には、アプリが必ず入れる日時が無い。1回書かせる
    await openDetail(page, spare);
    await memoBox(page).fill('形をそろえる');
    await expect.poll(async () => (await read(store)).notes[spare]?.memo, SLOW).toBe('形をそろえる');
    await expect.poll(async () => JSON.parse(await store.text('private/library.json')).exportDate, SLOW).toBeTruthy();
    await expect.poll(() => pending(page), SLOW).toBe(null);
    await reopen(page);
    return store;
}
export async function reopen(page, books = 5) {
    if (page.url() === 'about:blank') await page.goto('index.html'); else await page.reload();
    await waitForHubStartupForTest(page);
    await waitForAppLoaded(page, { books });
    await page.evaluate(() => { window.__keepToast = true; });
}

/** 次の書き込みを止める (保存先に届く前)。end() = 届ける (送ったページがもう無くても、保存先には届く)・drop() = 届かなかった形にする */
export async function holdWrite(page, kind) {
    if (kind === 'local') {
        await page.evaluate(() => {
            const proto = FileSystemFileHandle.prototype; const real = proto.createWritable;
            const h = window.__hold = { held: false }; const gate = new Promise((r) => { h.end = r; });
            proto.createWritable = async function (...a) { if (!h.held) { h.held = true; await gate; } return real.apply(this, a); };
        });
        return { held: () => page.evaluate(() => window.__hold.held), end: () => page.evaluate(() => window.__hold?.end()), drop: async () => {} }; // フォルダは、ページと一緒に書きかけも消える
    }
    let held = false; let end;
    const gate = new Promise((r) => { end = r; });
    await page.route(kind === 'hub' ? 'https://mockhub.test/data**' : 'https://api.github.com/**', async (route) => {
        if (['GET', 'OPTIONS', 'HEAD'].includes(route.request().method()) || held) return route.fallback();
        held = true;
        return (await gate) ? route.fallback() : route.abort().catch(() => {});
    });
    return { held: async () => held, end: async () => end(true), drop: async () => end(false) };
}
/** 保存先へつながらない形にする。back() でつながる */
export async function cut(page, kind) {
    if (kind === 'local') {
        await page.evaluate(() => {
            const proto = FileSystemFileHandle.prototype; const real = proto.createWritable; window.__cut = { on: true, hits: 0 };
            proto.createWritable = async function (...a) { if (window.__cut.on) { window.__cut.hits += 1; throw new DOMException('書けない', 'NoModificationAllowedError'); } return real.apply(this, a); };
        });
        return { hits: () => page.evaluate(() => window.__cut.hits), back: () => page.evaluate(() => { window.__cut.on = false; }) };
    }
    const net = { on: true, hits: 0 };
    await page.route(kind === 'hub' ? 'https://mockhub.test/**' : 'https://api.github.com/**', (route) => { if (!net.on) return route.fallback(); net.hits += 1; return route.abort('internetdisconnected'); });
    return { hits: async () => net.hits, back: async () => { net.on = false; await page.evaluate(() => window.dispatchEvent(new Event('online'))); } };
}

// ===== 別の端末 =====
export async function otherDevice(page, store) {
    const other = await prepareOtherDeviceForTest(page, store.state);
    await other.goto('index.html');
    await waitForHubStartupForTest(other);
    await waitForAppLoaded(other, { minBooks: 1 });
    return other;
}
/** 別の端末が、本 asin のひとことと★を直す (フォルダではファイルの書き換え = 外の同期の代わり) */
export async function rateElsewhere(page, kind, store, asin) {
    const memo = '別の端末の字';
    if (kind === 'local') {
        const n = JSON.parse(await store.text(NOTES));
        n.notes[asin] = { ...n.notes[asin], rating: 1, memo };
        await touchLocalFileForTest(page, 'write', NOTES, JSON.stringify(n, null, 2), DIR);
        return;
    }
    const other = await otherDevice(page, store);
    await openDetail(other, asin);
    await star(other, 1);
    await memoBox(other).fill(memo);
    await expect.poll(async () => { const n = JSON.parse(await store.text(NOTES)).notes[asin]; return [n?.memo, n?.rating]; }, SLOW).toEqual([memo, 1]);
    await expect.poll(() => pending(other), SLOW).toBe(null);
    await closeOtherDeviceForTest(other);
}
