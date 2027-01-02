// 保存先3つ (模擬のハブ・模擬の GitHub・ブラウザの中の本物のフォルダ=chromium だけ) で、送っている途中の操作と、別の端末の直しを作る前提 (イシュー#1215 から出した・#1218)。
// 別の端末は、ハブと GitHub では2つ目のコンテキストの本物のアプリ、フォルダではファイルの書き換え (外の同期の代わり)。
import { expect } from './test-base.js';
import { createHomeStore, openHome } from './home-stores.js';
import { touchLocalFileForTest } from './gate-local.js';
import { prepareOtherDeviceForTest, closeOtherDeviceForTest } from './gate-device.js';
import { waitForHubStartupForTest } from './gate-hub.js';
import { waitForAppLoaded } from './app-misc.js';

export const ASIN = 'B000000002';
export const OTHER = 'B000000003';
export const ADDED = 'B000000004'; // 本棚に入れていない本
export const SPARE = 'B000000005';
export const MEMO = `private/books/${ASIN}__フィクスチャの本_2.md`;
export const NOTES = 'private/notes.json';
export const SLOW = { timeout: 20_000 };
export const LIST = { fixshelf: ['B000000001', ASIN, OTHER], child: [OTHER, ASIN, 'B000000001'] };
const metaOf = (slug, internalId, name, parent) => ({ internalId, slug, name, iconName: 'library', description: '', parent, isPublic: false, createdAt: '2026-06-12T00:00:00.000Z' });
const filesOf = (note) => ({
    [NOTES]: { notes: { B000000001: { rating: 5 }, [ASIN]: { memo: '元のひとこと', rating: 5, ratedAt: '2026-05-05T03:00:00.000Z', hasDetailMemo: true, ...note }, [OTHER]: { rating: 3 } } },
    'private/bookshelves.json': { bookshelves: [{ internalId: 'fixall001', slug: 'all', name: 'すべて', isSpecial: true }, metaOf('fixshelf', 'fixshelf01', 'テスト本棚', null), metaOf('child', 'child01', '子の本棚', 'fixshelf01')] },
    'private/bookshelves/fixshelf.json': { books: LIST.fixshelf },
    'private/bookshelves/child.json': { books: LIST.child },
    [MEMO]: '読書ノートの中身',
});

export const pane = (page) => page.locator('#book-detail-pane');
export const memoBox = (page) => pane(page).locator('.note-textarea[data-scope="all"]');
export async function openDetail(page, asin) {
    await page.evaluate((a) => { const b = window.bookshelf; b.showBookDetail(b.books.find((x) => x.asin === a)); }, asin);
    await expect(pane(page).locator(`.star-rating[data-asin="${asin}"]`).first()).toBeVisible();
    await expect(memoBox(page)).toBeVisible();
}
export const star = (page, n) => pane(page).locator(`.star-rating .star[data-rating="${n}"]`).first().click();

/** 本の詳細の欄を画面から変える (保存した記録の欄の名前で引く) */
export const EDIT = {
    memo: (page, v) => memoBox(page).fill(v),
    rating: (page, v) => star(page, v),
    readDate: async (page, v) => { await pane(page).locator('.bd-readdate-edit').click(); await pane(page).locator('.bd-readdate-input').fill(v); await pane(page).locator('.bd-readdate-save').click(); },
};

/** 保存したファイルのうち、4つの操作で変わり得る物の全部 */
export async function saved(store) {
    const json = async (p) => JSON.parse(await store.text(p) || 'null');
    const { notes } = await json(NOTES);
    delete notes[SPARE]?.memoAt; // 試験の途中でひとことを書く本。書いた時刻だけは決まらない
    return {
        notes,
        exclusions: (await json('private/exclusions.json'))?.excludedASINs || [],
        library: (await json('private/library.json')).books.map((b) => [b.asin, b.title]),
        all: (await json('private/bookshelves/all.json')).books,
        fixshelf: (await json('private/bookshelves/fixshelf.json')).books,
        child: (await json('private/bookshelves/child.json')).books,
        読書ノート: await store.text(MEMO),
    };
}
export const pending = (page) => page.evaluate(() => localStorage.getItem('virtualBookshelf_pendingSync'));
/** 送る物が無くなり、ファイルが want と同じになるまで待つ。少し待ってもそのまま (後から変わらない) */
export async function expectSaved(page, store, want) {
    await expect.poll(() => saved(store).catch(() => null), SLOW).toEqual(want);
    await expect.poll(() => pending(page), SLOW).toBe(null);
    await page.waitForTimeout(1500);
    expect(await saved(store)).toEqual(want);
    await expect(page.locator('.conflict-dialog')).toHaveCount(0);
}

export async function start(page, kind, note) {
    const store = createHomeStore(kind, { files: filesOf(note) });
    if (kind === 'local') {
        // 読書ノートのフォルダを先に作る
        await page.goto('index.html');
        await page.evaluate(async () => {
            const d = await (await navigator.storage.getDirectory()).getDirectoryHandle('home-stores', { create: true });
            await (await d.getDirectoryHandle('private', { create: true })).getDirectoryHandle('books', { create: true });
        });
    }
    // 知らせは6秒で消える。別の端末の操作を待つ間は出したままにする
    await page.addInitScript(() => { const real = window.setTimeout; window.setTimeout = (f, ms, ...a) => real(f, ms >= 5000 && ms <= 9000 && window.__keepToast ? 90_000 : ms, ...a); });
    await openHome(page, store);
    const mem = store.state?.files;
    store.text = kind === 'local' ? (p) => touchLocalFileForTest(page, 'read', p, null, 'home-stores')
        : kind === 'hub' ? async (p) => mem.get(p)?.content ?? null
            : async (p) => { const v = await store.read(p); return v == null ? null : JSON.stringify(v); };
    // アプリが書いた形にそろえる (見本の library.json には、アプリが必ず入れる日時が無い)
    await openDetail(page, SPARE);
    await memoBox(page).fill('形をそろえる');
    await expect.poll(async () => (await saved(store)).notes[SPARE]?.memo, SLOW).toBe('形をそろえる');
    await expect.poll(async () => JSON.parse(await store.text('private/library.json')).exportDate, SLOW).toBeTruthy();
    await expect.poll(() => pending(page), SLOW).toBe(null);
    await page.reload();
    await waitForHubStartupForTest(page);
    await waitForAppLoaded(page, { books: 5 });
    await page.evaluate(() => { window.__keepToast = true; });
    await openDetail(page, ASIN);
    return store;
}

/** 次の書き込みを end() まで止める (保存先に届く前) */
export async function holdWrite(page, kind) {
    if (kind === 'local') {
        await page.evaluate(() => {
            const proto = FileSystemFileHandle.prototype; const real = proto.createWritable;
            const h = window.__hold = { held: false }; const gate = new Promise((r) => { h.end = r; });
            proto.createWritable = async function (...a) { if (!h.held) { h.held = true; await gate; } return real.apply(this, a); };
        });
        return { held: () => page.evaluate(() => window.__hold.held), end: () => page.evaluate(() => window.__hold.end()) };
    }
    let held = false; let end;
    const gate = new Promise((r) => { end = r; });
    await page.route(kind === 'hub' ? 'https://mockhub.test/data**' : 'https://api.github.com/**', async (route) => {
        if (['GET', 'OPTIONS', 'HEAD'].includes(route.request().method()) || held) return route.fallback();
        held = true; await gate; return route.fallback();
    });
    return { held: async () => held, end: async () => end() };
}
/** 次の保存を保存先へ書き、その返事だけを受け取れない形にする (イシュー#1221)。返事を待たずに読み直す場面を作る。
 *  file = フォルダの保存先で、書けた直後に止めるファイルの名前 (1ファイルずつ書くので、止める所で保存先に残る物が変わる)。
 *  戻り値は、保存先へ書けて止まるまで待つ関数 */
export async function loseAnswer(page, kind, file = 'sync-stamp.json') {
    await page.evaluate(([isFolder, name]) => {
        window.__written = false;
        const stop = () => { window.__written = true; return new Promise(() => {}); };
        if (isFolder) {
            const proto = FileSystemFileHandle.prototype; const real = proto.createWritable;
            proto.createWritable = async function (...a) {
                const w = await real.apply(this, a);
                if (this.name !== name) return w;
                const close = w.close.bind(w);
                w.close = async () => { await close(); await stop(); };
                return w;
            };
            return;
        }
        const real = window.fetch;
        window.fetch = async (...a) => {
            const res = await real(...a);
            if (res.ok && ((a[1] && a[1].method) || 'GET') !== 'GET' && String(a[0]).includes(name)) await stop();
            return res;
        };
    }, [kind === 'local', kind === 'local' ? file : kind === 'hub' ? '/data/batch' : '/git/refs/']);
    return () => page.waitForFunction(() => window.__written === true, null, { timeout: 15_000 });
}
/** 保存先へつながらない形にする。戻す関数を返す */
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

/** 別の端末が直す: ほかの本のひとことと★。same = 同じ本 (ASIN) も。同じ本で変える物は field (ひとこと・★・読了日) と value */
export async function changeElsewhere(page, kind, store, { same, field = 'memo', value = '別の端末のひとこと' }) {
    if (kind === 'local') {
        const n = JSON.parse(await store.text(NOTES));
        n.notes[OTHER] = { ...n.notes[OTHER], rating: 1, memo: '別の端末の字' };
        if (same) n.notes[ASIN] = { ...n.notes[ASIN], [field]: value };
        await touchLocalFileForTest(page, 'write', NOTES, JSON.stringify(n, null, 2), 'home-stores');
        return;
    }
    const other = await otherDevice(page, store);
    await openDetail(other, OTHER);
    await star(other, 1);
    await memoBox(other).fill('別の端末の字');
    if (same) { await openDetail(other, ASIN); await EDIT[field](other, value); }
    await expect.poll(async () => { const { notes } = await saved(store); return [notes[OTHER]?.memo, notes[OTHER]?.rating, same ? notes[ASIN]?.[field] : '']; }, SLOW).toEqual(['別の端末の字', 1, same ? value : '']);
    await expect.poll(() => pending(other), SLOW).toBe(null);
    await closeOtherDeviceForTest(other);
}
export async function otherDevice(page, store) {
    const other = await prepareOtherDeviceForTest(page, store.state);
    await other.goto('index.html');
    await waitForHubStartupForTest(other);
    await waitForAppLoaded(other, { minBooks: 1 });
    return other;
}
