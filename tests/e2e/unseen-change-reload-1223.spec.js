// 手元の保存は、変えていないファイルを送らないので、別の端末がそのファイルを変えた事に気づかない。気づかないままページを読み直しても、
// 別の端末の変更も手元の変更も黙って消えず、両方が同じ物を変えた時だけ、今ある箱が出る (イシュー#1223)。
import { test, expect } from './helpers/test-base.js';
import { closeOtherDeviceForTest } from './helpers/gate-device.js';
import { touchLocalFileForTest } from './helpers/gate-local.js';
import { waitForHubStartupForTest } from './helpers/gate-hub.js';
import { waitForAppLoaded } from './helpers/app-misc.js';
import { ASIN, OTHER, ADDED, SPARE, SLOW, LIST, memoBox, openDetail, star, saved, pending, start, loseAnswer, changeElsewhere, otherDevice } from './helpers/late-edit-stores.js';

const MINE = '送った後に手元で打った字';
const SHELF = 'private/bookshelves/fixshelf.json';
const SETTINGS = 'private/settings.json';
const boxIds = (page) => page.locator('.conflict-dialog').evaluateAll((els) => els.map((el) => el.id));
const without = (list, a) => list.filter((x) => x !== a);

// 別の端末がする事 (2つ目のコンテキストの本物のアプリ)
const THEIRS = {
    足す: (b, a) => { const s = b.userData.bookshelves.find((x) => x.id === 'fixshelf'); s.books = [...s.books, a]; b.userData.bookOrder.fixshelf = s.books; },
    外す: (b) => { const s = b.userData.bookshelves.find((x) => x.id === 'fixshelf'); s.books = s.books.filter((x) => x !== 'B000000001'); b.userData.bookOrder.fixshelf = s.books; },
    除外: (b, a) => { b.userData._storage.exclusions = [...(b.userData._storage.exclusions || []), a]; },
    新しい本棚: (b) => { b.userData.bookshelves.push({ id: 'newshelf', internalId: 'newshelf01', name: '新しい棚', iconName: 'library', parent: null, appliedPlugins: [], books: ['B000000001'], notes: {} }); b.userData.bookOrder.newshelf = ['B000000001']; },
    設定: (b) => { b.userData.settings.ogpSiteName = '別の端末の名前'; b.userData.settings._updatedAt = { ...b.userData.settings._updatedAt, ogpSiteName: Date.now() }; },
};
const shelvesOf = async (store) => JSON.parse(await store.text('private/bookshelves.json')).bookshelves.map((b) => b.slug);
/** 保存先の姿と、手元の姿を、同じ形で返す */
const remote = async (store) => {
    const s = await saved(store);
    return { 本棚: s.fixshelf, 除外: s.exclusions, 棚の一覧: await shelvesOf(store), 星: s.notes[SPARE]?.rating || 0, 相手の本: s.notes[OTHER]?.memo || '', 手元の字: s.notes[ASIN]?.memo, 名前: JSON.parse(await store.text(SETTINGS)).ogpSiteName || '' };
};
const local = (page) => page.evaluate(([asin, other, spare]) => {
    const u = window.bookshelf.userData;
    return { 本棚: u.bookshelves.find((x) => x.id === 'fixshelf').books, 除外: u._storage.exclusions || [], 棚の一覧: u.bookshelves.map((x) => x.id), 星: u.notes[spare]?.rating || 0, 相手の本: u.notes[other]?.memo || '', 手元の字: u.notes[asin]?.memo, 名前: u.settings.ogpSiteName || '' };
}, [ASIN, OTHER, SPARE]);
const START = { 本棚: LIST.fixshelf, 除外: [], 棚の一覧: ['all', 'fixshelf', 'child'], 星: 2, 相手の本: '', 手元の字: '元のひとこと', 名前: '' };
const now = async (page, store) => ({ 手元: await local(page), 保存先: await remote(store), 送り残し: await pending(page), 箱: await boxIds(page) });

async function byOther(page, store, what) {
    const before = store.state.files.get('private/sync-stamp.json')?.content;
    const other = await otherDevice(page, store);
    await other.evaluate(`(${THEIRS[what].toString()})(window.bookshelf, '${ADDED}'); window.bookshelf.saveUserData();`);
    await expect.poll(() => store.state.files.get('private/sync-stamp.json')?.content, SLOW).not.toBe(before);
    await expect.poll(() => pending(other), SLOW).toBe(null);
    await closeOtherDeviceForTest(other);
}
const addToShelf = (page, asin) => page.evaluate((a) => { const b = window.bookshelf; const s = b.userData.bookshelves.find((x) => x.id === 'fixshelf'); s.books = [...s.books, a]; b.userData.bookOrder.fixshelf = s.books; b.saveUserData(); }, asin);
async function setStar(page, n = 2) { await openDetail(page, SPARE); await star(page, n); }
/** ★が保存先に届き、返事も受け取った所まで */
async function starSaved(page, store) {
    await setStar(page);
    await expect.poll(async () => (await saved(store)).notes[SPARE]?.rating, SLOW).toBe(2);
    await expect.poll(() => pending(page), SLOW).toBe(null);
}
/** この後の保存を、保存先へ送らないまま止める */
const neverSend = (page) => page.evaluate(() => {
    const real = window.fetch;
    window.fetch = (...a) => (((a[1] && a[1].method) || 'GET') === 'POST' && String(a[0]).includes('/data/batch') ? new Promise(() => {}) : real(...a));
});
/** ひとことを打ち、端末の控えに入るまで待つ */
async function type(page, asin, text) {
    await openDetail(page, asin);
    await memoBox(page).fill(text);
    await expect.poll(() => page.evaluate((a) => JSON.parse(localStorage.getItem('virtualBookshelf_userData')).notes[a]?.memo, asin)).toBe(text);
}
async function reload(page) {
    await page.reload();
    await waitForHubStartupForTest(page);
    await waitForAppLoaded(page, { minBooks: 1 });
}
/** 手元と保存先の両方が want になり、少し待ってもそのまま・送り残しも箱も無い */
async function expectBoth(page, store, more) {
    const want = { ...START, ...more };
    const all = { 手元: want, 保存先: want, 送り残し: null, 箱: [] };
    await expect.poll(() => now(page, store).catch(() => null), SLOW).toEqual(all);
    await page.waitForTimeout(2500);
    expect(await now(page, store)).toEqual(all);
}

test.use({ viewport: { width: 1280, height: 900 }, timezoneId: 'Asia/Tokyo' });
test.beforeEach(() => test.setTimeout(90_000));

test.describe('保存の返事の前に読み直す hub', () => {
    const CASES = {
        足す: { 本棚: [...LIST.fixshelf, ADDED] },
        外す: { 本棚: without(LIST.fixshelf, 'B000000001') },
        除外: { 除外: [ADDED] },
        新しい本棚: { 棚の一覧: ['all', 'fixshelf', 'child', 'newshelf'] },
        設定: { 名前: '別の端末の名前' },
    };
    for (const [what, more] of Object.entries(CASES)) {
        test(`相手=${what}・手元=★`, async ({ page }) => {
            const store = await start(page, 'hub', {});
            await byOther(page, store, what);
            const written = await loseAnswer(page, 'hub');
            await setStar(page);
            await written();
            await reload(page);
            await expectBoth(page, store, more);
            if (what === '足す') await expect(page.locator('#sidebar-bookshelf-tree [data-bookshelf-id="fixshelf"]').first()).toContainText('4'); // 左の列の冊数
        });
    }

    test('相手=足す＋別の本のひとこと (ひとことの合わせが起きる)・手元=★', async ({ page }) => {
        const store = await start(page, 'hub', {});
        await byOther(page, store, '足す');
        await changeElsewhere(page, 'hub', store, {});
        const written = await loseAnswer(page, 'hub');
        await setStar(page);
        await written();
        await reload(page);
        await expectBoth(page, store, { 本棚: [...LIST.fixshelf, ADDED], 相手の本: '別の端末の字' });
    });

    test('相手=別の本のひとこと・手元=本棚だけ', async ({ page }) => {
        const store = await start(page, 'hub', {});
        await changeElsewhere(page, 'hub', store, {});
        const written = await loseAnswer(page, 'hub');
        await addToShelf(page, SPARE);
        await written();
        await reload(page);
        await expectBoth(page, store, { 本棚: [...LIST.fixshelf, SPARE], 相手の本: '別の端末の字', 星: 0 });
    });

    test('両方が同じ本棚を変えた: 本棚の名前の入った今の箱が出て、相手の本は保存先に残る', async ({ page }) => {
        const store = await start(page, 'hub', {});
        await byOther(page, store, '足す');
        const written = await loseAnswer(page, 'hub');
        await setStar(page);
        await written();
        await addToShelf(page, SPARE);
        await expect.poll(() => page.evaluate((a) => JSON.parse(localStorage.getItem('virtualBookshelf_userData')).bookshelves.find((x) => x.id === 'fixshelf').books.includes(a), SPARE)).toBe(true);
        await reload(page);
        await expect(page.locator('#sync-conflict-dialog .cfm-place')).toContainText('本棚「テスト本棚」', SLOW);
        expect([(await local(page)).本棚, (await remote(store)).本棚]).toEqual([[...LIST.fixshelf, SPARE], [...LIST.fixshelf, ADDED]]);
        // ［上書き］は、選んだとおり手元の物になり、もう箱は出ない
        await page.locator('#sync-conflict-dialog').getByRole('button', { name: 'この端末の内容で保存先を上書き' }).click();
        await expectBoth(page, store, { 本棚: [...LIST.fixshelf, SPARE] });
    });
});

test.describe('返事を受けた後、次の変更を送る前に読み直す hub', () => {
    test('相手=足す・手元=ひとこと', async ({ page }) => {
        const store = await start(page, 'hub', {});
        await byOther(page, store, '足す');
        await starSaved(page, store);
        await neverSend(page);
        await type(page, ASIN, MINE);
        await reload(page);
        await expectBoth(page, store, { 本棚: [...LIST.fixshelf, ADDED], 手元の字: MINE });
    });

    test('相手=別の本のひとこと・手元=本棚を保存した後にひとこと: 項目ごとに合わさる', async ({ page }) => {
        const store = await start(page, 'hub', {});
        await changeElsewhere(page, 'hub', store, {});
        await addToShelf(page, SPARE);
        await expect.poll(async () => (await saved(store)).fixshelf.includes(SPARE), SLOW).toBe(true);
        await expect.poll(() => pending(page), SLOW).toBe(null);
        await neverSend(page);
        await type(page, ASIN, MINE);
        await reload(page);
        await expectBoth(page, store, { 本棚: [...LIST.fixshelf, SPARE], 相手の本: '別の端末の字', 手元の字: MINE, 星: 0 });
    });
});

// ===== 見ていない変更を画面に出すための読み直し =====
test.describe('保存の後の読み直し hub', () => {
    /** 手元が見ていない変更が在り、読み直した後の最初の送信で止めた画面。見ていない変更は、ふだんは本棚に足した本。memo = 同じ本のひとこと (手元は本棚だけを変える) */
    async function held(page, { memo = false } = {}) {
        const store = await start(page, 'hub', {});
        if (memo) {
            await changeElsewhere(page, 'hub', store, { same: true });
            await addToShelf(page, SPARE);
            await expect.poll(async () => (await saved(store)).fixshelf.includes(SPARE), SLOW).toBe(true);
            await expect.poll(() => pending(page), SLOW).toBe(null);
            await neverSend(page);
            await addToShelf(page, ADDED);
        } else {
            await byOther(page, store, '足す');
            await starSaved(page, store);
            await neverSend(page);
            await type(page, ASIN, MINE);
        }
        const gate = { on: true, held: 0 }; let open;
        const wait = new Promise((r) => { open = r; });
        await page.route('https://mockhub.test/data/batch**', async (route) => {
            if (route.request().method() !== 'POST' || !gate.on) return route.fallback();
            gate.held += 1; await wait; return route.fallback();
        });
        await reload(page);
        await expect.poll(() => gate.held, SLOW).toBe(1);
        return { store, send: () => { gate.on = false; open(); } };
    }
    /** 次の読み直しを、読み終わって当てる直前で止める */
    const stopLoad = (page) => page.evaluate(() => {
        const s = window.bookshelf.storage; const real = s.loadAll.bind(s); const w = window.__load = { n: 0 }; const gate = new Promise((r) => { w.go = r; });
        s.loadAll = async () => { const state = await real(); w.n += 1; if (w.n === 1) await gate; return state; };
    });
    const loads = (page) => page.evaluate(() => window.__load.n);
    /** ひとことを打った直後 (保存の予約だけが在る) に、止めていた読み直しを当てる */
    const typeAndGo = (page) => page.evaluate(() => {
        const ta = document.querySelector('#book-detail-pane .note-textarea[data-scope="all"]');
        ta.focus(); ta.value = '打っている途中の字'; ta.dispatchEvent(new Event('input', { bubbles: true }));
        window.__load.go();
    });

    test('読み直しの間に★を変えた: ★も相手の本も残る', async ({ page }) => {
        const { store, send } = await held(page);
        await stopLoad(page);
        send();
        await expect.poll(() => loads(page), SLOW).toBe(1);
        await setStar(page, 4);
        await page.evaluate(() => window.__load.go());
        await expectBoth(page, store, { 本棚: [...LIST.fixshelf, ADDED], 手元の字: MINE, 星: 4 });
    });

    test('ひとことの欄に、まだ保存されていない字が在る: 字も相手の本も残る', async ({ page }) => {
        const { store, send } = await held(page);
        await stopLoad(page);
        send();
        await expect.poll(() => loads(page), SLOW).toBe(1);
        await openDetail(page, ASIN);
        await typeAndGo(page);
        await expectBoth(page, store, { 本棚: [...LIST.fixshelf, ADDED], 手元の字: '打っている途中の字' });
        await expect(memoBox(page)).toHaveValue('打っている途中の字');
    });

    test('まだ保存されていない字と、相手の字が、同じ本のひとこと: 黙って片方を消さず、今の箱が出る', async ({ page }) => {
        const { store, send } = await held(page, { memo: true });
        await stopLoad(page);
        send();
        await expect.poll(() => loads(page), SLOW).toBe(1);
        await openDetail(page, ASIN);
        await typeAndGo(page);
        await expect(page.locator('#sync-conflict-dialog .cfm-place')).toContainText('「フィクスチャの本 2」のひとこと', SLOW);
        expect([(await local(page)).手元の字, (await remote(store)).手元の字]).toEqual(['打っている途中の字', '別の端末のひとこと']);
    });

    test('変換の途中は読み直さず、変換が終わった後の保存で読み直す', async ({ page }) => {
        const { store, send } = await held(page);
        await openDetail(page, ASIN);
        await page.evaluate(() => {
            const s = window.bookshelf.storage; const real = s.loadAll.bind(s); window.__load = { n: 0 }; s.loadAll = () => { window.__load.n += 1; return real(); };
            const ta = document.querySelector('#book-detail-pane .note-textarea[data-scope="all"]');
            ta.focus(); ta.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true }));
            ta.value = '変換の途中'; ta.dispatchEvent(new InputEvent('input', { bubbles: true, isComposing: true }));
        });
        send();
        await expect.poll(() => pending(page), SLOW).toBe(null);
        await page.waitForTimeout(1500);
        expect(await loads(page)).toBe(0);
        await expect(memoBox(page)).toHaveValue('変換の途中');
        await page.evaluate(() => {
            const ta = document.querySelector('#book-detail-pane .note-textarea[data-scope="all"]');
            ta.value = '変換の終わった字'; ta.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true })); ta.dispatchEvent(new Event('input', { bubbles: true }));
        });
        await expectBoth(page, store, { 本棚: [...LIST.fixshelf, ADDED], 手元の字: '変換の終わった字' });
        expect(await loads(page)).toBe(1);
    });

    test('読み直しが失敗した: 続けて繰り返さず、次の保存でも相手の本は消えず、つながった後の保存で画面に出る', async ({ page }) => {
        const { store, send } = await held(page);
        await page.evaluate(() => { const s = window.bookshelf.storage; const real = s.loadAll.bind(s); window.__load = { n: 0, bad: true }; s.loadAll = () => { window.__load.n += 1; return window.__load.bad ? Promise.reject(new TypeError('Failed to fetch')) : real(); }; });
        send();
        await expect.poll(() => loads(page), SLOW).toBe(1);
        await page.waitForTimeout(5000);
        expect(await loads(page)).toBe(1);
        await setStar(page, 4);
        await expect.poll(async () => (await remote(store)).星, SLOW).toBe(4);
        await expect.poll(() => loads(page), SLOW).toBe(2);
        expect([(await remote(store)).本棚, (await local(page)).本棚]).toEqual([[...LIST.fixshelf, ADDED], LIST.fixshelf]);
        await page.evaluate(() => { window.__load.bad = false; });
        await setStar(page, 3);
        await expectBoth(page, store, { 本棚: [...LIST.fixshelf, ADDED], 手元の字: MINE, 星: 3 });
    });
});

// ===== 前からの動きのまま =====
test('ふつうの保存の返事の前に読み直す hub: 手元の字が残り、箱は出ない', async ({ page }) => {
    const store = await start(page, 'hub', {});
    const written = await loseAnswer(page, 'hub');
    await setStar(page);
    await written();
    await type(page, ASIN, MINE);
    await reload(page);
    await expectBoth(page, store, { 手元の字: MINE });
});

test('保存先に届く前に切れた hub: 手元は残り、どちらを使うかの箱が出る', async ({ page }) => {
    const store = await start(page, 'hub', {});
    await byOther(page, store, '足す');
    await neverSend(page);
    await setStar(page);
    await expect.poll(() => pending(page)).toBe('1');
    await reload(page);
    await expect(page.locator('#load-conflict-dialog')).toBeVisible(SLOW);
    expect([(await local(page)).星, (await local(page)).本棚, (await remote(store)).本棚]).toEqual([2, LIST.fixshelf, [...LIST.fixshelf, ADDED]]);
});

test('相手が本を蔵書に足した hub: どちらを使うかの箱が出て、相手の本は保存先に残る', async ({ page }) => {
    const store = await start(page, 'hub', {});
    const lib = JSON.parse(await store.text('private/library.json'));
    const books = [...lib.books, { ...lib.books[0], asin: 'B000000099', title: '相手が足した本' }];
    store.state.seq += 1;
    store.state.files.set('private/library.json', { content: JSON.stringify({ ...lib, books, exportDate: '2027-01-02T01:02:03.000Z' }, null, 2), etag: `"v${store.state.seq}"` });
    const written = await loseAnswer(page, 'hub');
    await setStar(page);
    await written();
    await reload(page);
    await expect(page.locator('#load-conflict-dialog')).toBeVisible(SLOW);
    expect((await saved(store)).library.map(([a]) => a)).toContain('B000000099');
});

for (const kind of ['github', 'local']) {
    test(`相手=足す・手元=★ ${kind}: 保存の時も読み直した後も箱が出て、相手の本は保存先に残る`, async ({ page, browserName }) => {
        test.skip(kind === 'local' && browserName !== 'chromium', 'この端末のフォルダは PC の Chrome/Edge だけ');
        const store = await start(page, kind, {});
        if (kind === 'github') {
            const other = await otherDevice(page, store);
            await addToShelf(other, ADDED);
            await expect.poll(async () => (await saved(store)).fixshelf.includes(ADDED), SLOW).toBe(true);
            await expect.poll(() => pending(other), SLOW).toBe(null);
            await closeOtherDeviceForTest(other);
        } else {
            const f = JSON.parse(await store.text(SHELF));
            await touchLocalFileForTest(page, 'write', SHELF, JSON.stringify({ ...f, books: [...f.books, ADDED] }, null, 2), 'home-stores');
        }
        await setStar(page);
        await expect(page.locator('#sync-conflict-dialog .cfm-place')).toContainText('本棚「テスト本棚」', SLOW);
        await page.reload();
        await waitForHubStartupForTest(page);
        await expect(page.locator('.conflict-dialog')).toHaveCount(1, SLOW);
        expect((await saved(store)).fixshelf).toEqual([...LIST.fixshelf, ADDED]);
    });
}

test('要求の数 hub: 見ていない変更が無ければ、保存は HEAD 1・POST 1、読み直しも前と同じ', async ({ page }) => {
    const store = await start(page, 'hub', {});
    const count = async (act) => {
        const from = store.state.requests.length;
        await act();
        await page.waitForTimeout(2500);
        return store.state.requests.slice(from).filter((r) => r.path.startsWith('/data')).reduce((o, r) => ({ ...o, [r.method]: (o[r.method] || 0) + 1 }), {});
    };
    const save = await count(() => starSaved(page, store));
    const plain = await count(() => reload(page));
    await neverSend(page);
    await type(page, ASIN, MINE);
    await page.waitForTimeout(1500);
    const left = await count(() => reload(page));
    console.log('要求の数', JSON.stringify({ 保存: save, 読み直し: plain, 送り残しで読み直し: left }));
    expect(save).toEqual({ HEAD: 1, POST: 1 });
    expect(left.POST).toBe(1);
    expect(left.GET).toBeLessThanOrEqual(plain.GET + 1);
});
