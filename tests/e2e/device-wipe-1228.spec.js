// 設定「同期」の「この端末のデータを消す」(イシュー#1228)。6通りの端末で、消した後の4つの置き場 (localStorage・sessionStorage・IndexedDB・Cache Storage) が
// 初めて開いた端末と同じになり、保存先のファイルが1字も変わらない事を見る。別のタブ・途中の読み直し・途中の失敗も見る。
import { test, expect, blockExternalForTest } from './helpers/test-base.js';
import { bootAccount, openGatedTab, putArticle, stubPicker, pickFolder, applyFolder, folderFiles, fillFolder, recordNotices } from './helpers/relogin.js';
import { settle, login, logout, filesOf, fillAccount, asinOf, star, starRow, openSection, prepare, destination, toastsOf, closeSettings } from './helpers/login-destination.js';
import { createHubStateForTest, mockGoogleSignInForTest, mockHubForTest, mockHubSessionForTest } from './helpers/gate-hub.js';
import { createMockGitHubForTest, mockGitHubForTest, mockGitHubConnectForTest, putGitHubFilesForTest, readGitHubFileForTest, seedGitHubLoginForTest } from './helpers/gate-github.js';
import { bootAppForTest } from './helpers/gate-setup.js';
import { openBookMemoInAppEditor, waitForBookMemoEditor, getBookMemoValue } from './helpers/book-memo.js';

test.describe.configure({ mode: 'parallel' });
test.setTimeout(100_000);
test.use({ actionTimeout: 15_000 });
const WAIT = { timeout: 20_000 };
const KEY = 'bookshelf_deviceWipe_v1', COVERS = 'bookshelf-covers-v1';
const DONE = 'この端末のデータを消しました。', FAILED = 'この端末のデータを消せませんでした。';
const OTHER_APP = { other_app_key: 'ほかのアプリ', theme: 'dark' };
const PERSONAL = /の本\d|の本棚|のひとこと|の読書ノート|の記事|の著者|@example\.com|下書きの字|taro/;
const LIBRARY = 'private/library.json';
/** 入り直した時に変わってよいファイル (規約の同意と、版の印)。初めての端末で同じ保存先に入った時にも変わる */
const ENTRY = ['private/settings.json', 'private/sync-stamp.json'];

const books = (page) => page.evaluate(() => (window.bookshelf?.books || []).length);
const state = (page) => page.evaluate((k) => (JSON.parse(localStorage.getItem(k) || 'null') || {}).state, KEY);
/** 端末の4つの置き場の控え。試験の補助が開くたびに置く物は入れない */
const dump = (page) => page.evaluate(async () => {
    const own = ['gateHubSeeded', 'gateGitHubSeeded', 'device1166', 'ui1166', 'pick1208', 'gh1208', 'cut1228'];
    const o = { ls: Object.fromEntries(Object.entries({ ...localStorage }).filter(([k]) => k !== 'bookshelf.flag.syncRetryDelaysMs')), ss: Object.fromEntries(Object.entries({ ...sessionStorage }).filter(([k]) => !own.includes(k))), idb: {}, cache: {} };
    for (const d of await indexedDB.databases()) o.idb[d.name] = await new Promise((ok, ng) => {
        const q = indexedDB.open(d.name); q.onerror = () => ng(q.error);
        q.onsuccess = async () => { const db = q.result; let n = 0; for (const s of db.objectStoreNames) n += await new Promise((k) => { const a = db.transaction(s).objectStore(s).count(); a.onsuccess = () => k(a.result); }); db.close(); ok(n); };
    });
    for (const n of await caches.keys()) o.cache[n] = (await (await caches.open(n)).keys()).map((r) => r.url);
    return o;
});
const sizes = (d) => ({ localStorage: Object.keys(d.ls).length, sessionStorage: Object.keys(d.ss).length, IndexedDB: Object.values(d.idb).reduce((a, b) => a + b, 0), 表紙: (d.cache[COVERS] || []).length });
const report = (name, v) => test.info().annotations.push({ type: `1228 ${name}`, description: JSON.stringify(v) });
const diff = (a, b) => { const A = new Map(a), B = new Map(b); return [...new Set([...A.keys(), ...B.keys()])].filter((k) => A.get(k) !== B.get(k)).sort(); };

/** 画面の操作だけでは短い時間で作れない物を足す: 表紙・共有画像の控え・下書き・拡張の鍵・ほかのアプリの鍵 */
const fillPlaces = (page, { drafts = true, cover = true } = {}) => page.evaluate(async ([other, covers, drafts, cover]) => {
    for (const [k, v] of Object.entries(other)) localStorage.setItem(k, v);
    localStorage.setItem('plugin-dark-theme:on', '1');
    if (drafts) localStorage.setItem('bookshelf_art_draft_x1', '{"title":"記事の下書きの字"}');
    sessionStorage.setItem('bookshelf_test1228', '報告の下書きの字');
    if (cover) await (await caches.open(covers)).put('https://m.media-amazon.com/images/P/B0ABOOK01.jpg', new Response('x'));
    await new Promise((ok, ng) => {
        const q = indexedDB.open('bookshelf-art-ogp', 1);
        q.onupgradeneeded = () => q.result.createObjectStore('art', { keyPath: 'id' });
        q.onerror = () => ng(q.error);
        q.onsuccess = () => { const t = q.result.transaction('art', 'readwrite'); t.objectStore('art').put({ id: 'aaaaaaaa01', title: 'Aの記事' }); t.oncomplete = () => { q.result.close(); ok(); }; };
    });
}, [OTHER_APP, COVERS, drafts, cover]);

const wipeBox = (page) => page.locator('.cfm-overlay .cfm-box');
async function openBox(page) {
    await openSection(page, 'sync-section');
    await page.locator('#device-wipe-btn').click();
    await expect(wipeBox(page)).toBeVisible();
    return (await page.locator('.cfm-overlay .cfm-message').innerText()).split('\n').map((s) => s.trim()).filter(Boolean);
}
/** 箱の［消す］を押し、消し終わって (または失敗して) 開き直したアプリが出るまで待つ */
async function pressWipe(page, end = 'done') {
    await page.locator('.cfm-overlay .cfm-ok').click();
    await expect.poll(() => state(page).catch(() => null), WAIT).toBe(end);
    await page.waitForFunction(() => window.bookshelf?.userData);
    await settle(page);
}
async function wipe(page, end) { await openBox(page); await pressWipe(page, end); }

/** 何も無い別の端末 */
async function freshDevice(page) {
    const context = await page.context().browser().newContext({ baseURL: test.info().project.use.baseURL, viewport: page.viewportSize(), serviceWorkers: 'block' });
    await blockExternalForTest(context);
    return context.newPage();
}

// ===== 保存先3つ: 中身は同じ (A の本5冊・本棚・ひとこと・読書ノート・記事) =====
/** 記事を足し、読書ノートを、アプリが書いた時の形 (ファイルの名前と、在る事の印) にする */
const arrange = (h) => {
    putArticle(h);
    const old = `private/books/${asinOf('A', 1)}__note.md`, notes = h.files.get('private/notes.json'), all = JSON.parse(notes.content);
    all.notes[asinOf('A', 1)].hasDetailMemo = true;
    h.files.set('private/notes.json', { ...notes, content: JSON.stringify(all) });
    h.files.set(`private/books/${asinOf('A', 1)}__Aの本1.md`, h.files.get(old)); h.files.delete(old);
};
const content = () => { const h = { files: new Map(), seq: 0 }; fillAccount(h, 'A', 5); arrange(h); return Object.fromEntries(filesOf(h)); };
const gitFiles = (gh) => [...gh.trees.get(gh.commits.get(gh.head).tree).keys()].map((p) => [p, readGitHubFileForTest(gh, p)]).sort((a, b) => (a[0] < b[0] ? -1 : 1));
async function useFolder(page) { await pickFolder(page, 'X'); if (await applyFolder(page).isVisible()) await applyFolder(page).click(); await page.waitForTimeout(2500); await settle(page); await takeRemote(page); }
async function takeRemote(page) { const d = page.locator('#load-conflict-dialog'); if (await d.isVisible()) { await d.locator('.cfm-remote').click(); await settle(page); } }
const writeFolder = (page, files) => page.evaluate(async (files) => {
    const root = await (await navigator.storage.getDirectory()).getDirectoryHandle('X', { create: true });
    for (const [path, text] of files) { const parts = path.split('/'); let d = root; for (const n of parts.slice(0, -1)) d = await d.getDirectoryHandle(n, { create: true }); const w = await (await d.getFileHandle(parts.at(-1), { create: true })).createWritable(); await w.write(text); await w.close(); }
}, files);

const STORE = {
    hub: {
        async boot(page) { const w = await bootAccount(page, { arrange }); return { files: async () => filesOf(w.hub), sent: () => w.ctl.sent.length, w }; },
        async enter(page) { await login(page); await settle(page); await takeRemote(page); },
        async fresh(page, files) {
            await mockGoogleSignInForTest(page);
            const hub = createHubStateForTest({ uid: 'uid-a', siteId: 's-a', key: 'hk_a', email: 'a@example.com' });
            files.forEach(([p, c]) => { hub.seq += 1; hub.files.set(p, { content: c, etag: `"v${hub.seq}"` }); });
            await mockHubForTest(page, hub); await mockHubSessionForTest(page, hub); await bootAppForTest(page); await settle(page);
            return async () => filesOf(hub);
        }
    },
    github: {
        async mock(page, files) { const gh = createMockGitHubForTest(); putGitHubFilesForTest(gh, files); await mockGitHubForTest(page, gh); await mockGitHubConnectForTest(page, gh); return gh; },
        async boot(page) {
            const gh = await this.mock(page, content());
            await seedGitHubLoginForTest(page, gh); await bootAppForTest(page); await settle(page);
            return { files: async () => gitFiles(gh), sent: () => gh.requests.filter((r) => !['GET', 'HEAD', 'OPTIONS'].includes(r.method)).length };
        },
        async enter(page) {
            await openSection(page, 'sync-section');
            await page.locator('#sync-method-select').selectOption('github');
            await page.locator('#github-connect-btn').click();
            await page.locator('#github-repo-select').selectOption('taro/my-book-backup', WAIT);
            await expect(page.locator('#github-branch-select')).toHaveValue('main', WAIT);
            await page.locator('#github-save-repo-btn').click();
            await page.waitForTimeout(2500); await settle(page); await takeRemote(page);
        },
        async fresh(page, files) { const gh = await this.mock(page, Object.fromEntries(files)); await bootAppForTest(page); await settle(page); return async () => gitFiles(gh); }
    },
    local: {
        async boot(page) {
            await stubPicker(page); await bootAppForTest(page); await settle(page);
            await writeFolder(page, Object.entries(content())); await useFolder(page);
            return { files: async () => Object.entries(await folderFiles(page, 'X')).sort((a, b) => (a[0] < b[0] ? -1 : 1)), sent: () => 0 };
        },
        enter: useFolder,
        async fresh(page, files) { await stubPicker(page); await bootAppForTest(page); await settle(page); await writeFolder(page, files); return async () => Object.entries(await folderFiles(page, 'X')); }
    }
};
/** 前の版の見本のままだと、最初の保存で全部のファイルが書き直される。1回保存して、アプリが書く形にそろえる */
async function shape(page) {
    await star(page, asinOf('A', 2));
    await expect.poll(() => page.evaluate(() => localStorage.getItem('virtualBookshelf_pendingSync')), WAIT).toBe(null);
    await page.waitForTimeout(1500);
}
/** 本・本棚・ひとこと・★・読書ノート・記事が、画面に戻っているか */
async function expectAllBack(page) {
    await expect.poll(() => books(page), WAIT).toBe(5);
    await closeSettings(page);
    await page.evaluate(() => { location.hash = '#/bookshelf/all'; });
    await expect(page.locator('#bookshelf .book-item')).toHaveCount(5);
    await expect(page.locator('#app-sidebar')).toContainText('Aの本棚');
    await page.locator(`#bookshelf .book-item[data-asin="${asinOf('A', 2)}"]`).click();
    await expect(starRow(page, asinOf('A', 2))).toHaveAttribute('data-current-rating', '4');
    await page.evaluate((a) => { location.hash = `#book/${a}`; }, asinOf('A', 1));
    await expect(page.locator('#book-detail-pane .note-textarea[data-scope="all"]')).toHaveValue('Aのひとこと');
    await openBookMemoInAppEditor(page, asinOf('A', 1)); await waitForBookMemoEditor(page, WAIT);
    expect(await getBookMemoValue(page)).toContain('Aの読書ノート');
    await page.goto('about:blank'); await page.goto('index.html'); await settle(page); // フォルダの口が戻ってから、記事の一覧を開く
    await page.evaluate(() => { location.hash = '#/publish'; });
    await expect(page.locator('#art-list-view')).toContainText('Aの記事', WAIT);
}
/** 消した後の端末: 初めて開いた端末と同じ鍵 (違いは印1つ)・人の中身0件・ほかのアプリの鍵は残る */
async function expectEmptied(page, name, before) {
    const after = await dump(page);
    const fresh = await freshDevice(page); await bootAppForTest(fresh); await settle(fresh);
    const first = await dump(fresh);
    await fresh.context().close();
    report(name, { 前: sizes(before), 後: sizes(after), 初めての端末: sizes(first) });
    const { [KEY]: mark, ...ls } = after.ls;
    expect(JSON.parse(mark)).toEqual({ v: 1, at: expect.any(Number), state: 'done' });
    for (const [k, v] of Object.entries(OTHER_APP)) { expect(ls[k], 'ほかのアプリの鍵').toBe(v); delete ls[k]; }
    expect(Object.keys(ls).sort()).toEqual(Object.keys(first.ls).sort());
    expect(Object.keys(after.ss).sort()).toEqual(Object.keys(first.ss).sort());
    expect(sizes(after).IndexedDB).toBe(0);
    expect(after.cache[COVERS], '表紙の控え').toBeUndefined();
    expect(JSON.stringify(after)).not.toMatch(PERSONAL);
    expect(await books(page)).toBe(0);
}

for (const kind of ['hub', 'github', 'local']) test(`${kind}: 消した後は初めての端末と同じで、保存先は1字も変わらない。入り直すと全部戻る`, async ({ page, browserName }) => {
    test.skip(kind === 'local' && browserName === 'webkit', 'フォルダを選ぶ機能が無い');
    const s = await STORE[kind].boot(page);
    await shape(page); await fillPlaces(page);
    expect(await books(page)).toBe(5);
    const before = await dump(page), files = await s.files(), sent = s.sent();
    expect(sizes(before).IndexedDB).toBeGreaterThan(0); expect(JSON.stringify(before)).toMatch(PERSONAL);
    await wipe(page);
    await expect(page.locator('.toast', { hasText: DONE })).toBeVisible();
    await expect(page.locator('#dashboard')).toBeVisible();
    await expectEmptied(page, kind, before);
    expect(diff(files, await s.files()), '消した後の保存先の差').toEqual([]);
    expect(s.sent(), '送った物').toBe(sent);

    await STORE[kind].enter(page);
    await expectAllBack(page);
    await page.waitForTimeout(2500);
    const changed = diff(files, await s.files());
    // 初めての端末で、同じ中身の保存先に入った時に書く物と比べる
    const other = await freshDevice(page), read = await STORE[kind].fresh(other, files);
    await STORE[kind].enter(other); await expect.poll(() => books(other), WAIT).toBe(5); await other.waitForTimeout(2500);
    const first = diff(files, await read());
    await other.context().close();
    report(`${kind} 保存先の差`, { ファイル: files.length, 消した後: 0, 入り直した後: changed, 初めての端末で入った時: first });
    expect(changed).toEqual(first);
    expect(changed.filter((p) => !ENTRY.includes(p))).toEqual([]);

    // 消し終わった印が残ったまま開き直しても、もう1回は消さない
    await page.reload(); await settle(page);
    expect([await books(page), await state(page), await destination(page)]).toEqual([5, 'done', kind]);
});

test('保存先なし: 消した後は初めての端末と同じ。箱は「元に戻せません」と書き出しを伝える', async ({ page }) => {
    await prepare(page, { mark: 'none', device: { books: 3, shelves: 1, notes: 2 }, account: 'empty' });
    await fillPlaces(page);
    const before = await dump(page);
    expect(await openBox(page)).toEqual(['本 3冊、本棚 1個、ひとこと・評価 2件、記事 1件などを消します。', '保存先が未設定のため、元に戻せません。', '残す時は、先に「全データを書き出す」を使います。', '書き出しに入るのは、本・本棚・ひとこと・評価です。']);
    await pressWipe(page);
    await expect(page.locator('.toast', { hasText: DONE })).toBeVisible();
    await expectEmptied(page, '保存先なし', before);
});

test('ログアウト後: アカウントのデータは残ると伝え、消した後は初めての端末と同じ', async ({ page }) => {
    const s = await STORE.hub.boot(page);
    await shape(page); await fillPlaces(page, { drafts: false }); await logout(page);
    const before = await dump(page), files = await s.files();
    expect((await openBox(page)).slice(0, 3)).toEqual(['本 5冊、本棚 1個、ひとこと・評価 2件などを消します。', 'ログアウトした Asayake アカウントのデータは残ります。', 'アカウントを削除した時は、元に戻せません。']);
    await pressWipe(page);
    await expectEmptied(page, 'ログアウト後', before);
    expect(diff(files, await s.files())).toEqual([]);
});

test('アカウント削除後: 消した後は初めての端末と同じ', async ({ page }) => {
    await STORE.hub.boot(page);
    await shape(page); await fillPlaces(page);
    await openSection(page, 'account-section');
    await page.locator('#account-delete-btn').click();
    await expect(wipeBox(page)).toContainText('この端末のデータは、「同期」で消せます。');
    const loaded = page.waitForEvent('load'); await page.locator('.cfm-overlay .cfm-ok').click(); await loaded; await settle(page);
    const before = await dump(page);
    expect(JSON.stringify(before), '削除の後も端末に残っている').toMatch(/Aの本1/);
    await wipe(page);
    await expectEmptied(page, 'アカウント削除後', before);
});

test.describe('Service Worker が動いている時', () => {
    test.use({ serviceWorkers: 'allow' });
    test('表紙の控えが消える。残すアプリの部品の控えに、人の中身の URL は無い', async ({ page, browserName }) => {
        test.skip(browserName === 'webkit', 'Service Worker が動くと、模擬の保存先へ通信を向けられない');
        await STORE.hub.boot(page);
        await page.evaluate(() => navigator.serviceWorker.ready.then(() => 1));
        await page.reload(); await settle(page); await shape(page); await fillPlaces(page, { cover: false }); // 表紙は Service Worker が本当に控えた物だけ
        const before = await dump(page);
        expect((before.cache[COVERS] || []).length).toBeGreaterThan(0);
        await wipe(page);
        const after = await dump(page);
        const rest = Object.keys(after.cache);
        report('Service Worker', { 前: Object.fromEntries(Object.entries(before.cache).map(([k, v]) => [k, v.length])), 後: Object.fromEntries(Object.entries(after.cache).map(([k, v]) => [k, v.length])) });
        expect(rest).not.toContain(COVERS);
        expect(rest.length, 'アプリの部品の控えは残る').toBeGreaterThan(0);
        expect(Object.values(after.cache).flat().filter((u) => /amazon|mockhub|uid-a|s-a\b|B0ABOOK|private\//.test(u))).toEqual([]);
        expect(JSON.stringify([after.ls, after.ss])).not.toMatch(PERSONAL);
    });
});

// ===== 箱 =====
const exact = (page) => page.evaluate(() => JSON.stringify([Object.entries({ ...localStorage }).sort(), Object.entries({ ...sessionStorage }).sort()]));
test('［キャンセル］・Esc・Enter だけでは、端末も保存先も1字も変わらない', async ({ page }) => {
    const s = await STORE.hub.boot(page);
    await shape(page); await fillPlaces(page);
    await openSection(page, 'sync-section');
    const before = await exact(page), files = await s.files();
    const box = ['Asayake アカウントのデータは残ります。', 'ログアウトし、初めて開いた時の状態に戻します。', 'まだ保存先に届いていない物は、元に戻せません：記事 1件'];
    for (const way of [() => page.locator('.cfm-overlay .cfm-cancel').click(), () => page.keyboard.press('Escape'), () => page.keyboard.press('Enter')]) {
        await page.locator('#device-wipe-btn').click();
        await expect(wipeBox(page)).toBeVisible();
        expect((await page.locator('.cfm-overlay .cfm-message').innerText()).split('\n').filter(Boolean)).toEqual(box);
        await way();
        await expect(wipeBox(page)).toHaveCount(0);
        await page.waitForTimeout(300);
        expect(await exact(page)).toBe(before);
        await expect(page.locator('#device-wipe-btn')).toBeEnabled();
    }
    expect(diff(files, await s.files())).toEqual([]);
    expect(await books(page)).toBe(5);
});

test('届いていない変更・読書ノート・記事と、別の人の控えが在る時は、箱に種類と数が出る。消しても保存先へは送らない', async ({ page }) => {
    const s = await STORE.hub.boot(page);
    await shape(page);
    const files = await s.files();
    s.w.ctl.fail = /./; // ここから先の書き込みは届かない
    await star(page, asinOf('A', 3));
    await page.evaluate(() => {
        const dest = SyncConfigManager.destinationKey(SyncConfigManager.load());
        localStorage.setItem(`bookshelf_memo_draft_B1@${dest}`, '{}');
        localStorage.setItem('bookshelf_art_draft_x1', '{}'); localStorage.setItem('bookshelf_art_draft_x2', '{}');
        localStorage.setItem('bookshelf_shelved_v1:hub|x|other', JSON.stringify({ v: 1, at: 1, items: { bookshelf_art_draft_y: '{}' } }));
    });
    expect((await openBox(page)).slice(2)).toEqual(['まだ保存先に届いていない物は、元に戻せません：本や本棚の変更、読書ノート 1件、記事 2件', '別のアカウントの、届いていない下書き 1件も消えます。']);
    s.w.ctl.fail = null;
    await pressWipe(page);
    await page.waitForTimeout(1500);
    expect(Object.keys((await dump(page)).ls).filter((k) => /draft|shelved|pending/.test(k))).toEqual([]);
    expect(diff(files, await s.files())).toEqual([]);
});

// ===== 別のタブ =====
/** タブが自分で読み直して空になり、その後に何か操作した時と同じ待ちを置いても、端末に前の人の物が戻らない */
async function expectTabEmptied(page, tab) {
    await expect.poll(() => books(tab).catch(() => -1), WAIT).toBe(0);
    await tab.waitForTimeout(3000);
    expect(new URL(tab.url()).hash).toMatch(/^(#\/home)?$/);
    for (const p of [page, tab]) expect(JSON.stringify(await dump(p))).not.toMatch(PERSONAL);
    expect(await books(page)).toBe(0);
}
const openBook = async (tab, asin) => { await tab.bringToFront(); await tab.evaluate((a) => { location.hash = `#book/${a}`; }, asin); await starRow(tab, asin).locator('.star[data-rating="2"]').waitFor(); };
const rate = (tab, asin, n) => tab.evaluate(([a, n]) => { document.querySelector(`#book-detail-pane .star-rating[data-asin="${a}"] .star[data-rating="${n}"]`).click(); }, [asin, n]);
test('別のタブ (アカウント): ★を付けた直後に消しても、端末にも保存先にも書き戻らない', async ({ page }) => {
    const s = await STORE.hub.boot(page);
    await shape(page);
    const tab = await openGatedTab(page, s.w), files = await s.files(), sent = s.sent();
    await openBook(tab, asinOf('A', 3));
    await openBox(page);
    await rate(tab, asinOf('A', 3), 2); // 保存の待ち (0.8秒) が明ける前に消す
    await pressWipe(page);
    await expectTabEmptied(page, tab);
    expect(diff(files, await s.files())).toEqual([]);
    expect(s.sent(), '送った物').toBe(sent);
});
test('別のタブ (未設定): 印を見る前のタブが書こうとしても、消した本は書き戻らない', async ({ page }) => {
    await STORE.hub.boot(page); await logout(page);
    const tab = await page.context().newPage();
    // 読み直す前の一瞬を作る: このタブには storage の出来事を届けない (裏で止まっていたタブと同じ)
    await tab.addInitScript(() => { if (!sessionStorage.getItem('cut1228')) window.addEventListener('storage', (e) => e.stopImmediatePropagation(), true); });
    await bootAppForTest(tab); await settle(tab);
    await openBook(tab, asinOf('A', 2));
    await page.bringToFront(); await wipe(page);
    // 消えた事を知らないまま、もう1回★を変える
    await rate(tab, asinOf('A', 2), 5);
    await tab.waitForTimeout(2500);
    expect(Object.keys((await dump(page)).ls)).not.toContain('virtualBookshelf_library');
    expect(JSON.stringify(await dump(page))).not.toMatch(PERSONAL);
    // 前に出た時に気づいて読み直す
    await tab.evaluate(() => { sessionStorage.setItem('cut1228', '1'); document.dispatchEvent(new Event('visibilitychange')); });
    await expectTabEmptied(page, tab);
});
test('別のタブが送っている途中: 送り終わりを待ってから読み直す。保存先は壊れず、端末へは書き戻らない', async ({ page }) => {
    const s = await STORE.hub.boot(page);
    await shape(page);
    const tab = await openGatedTab(page, s.w), files = await s.files(), net = { on: 0, done: 0 };
    await tab.route(/\/data\/batch/, async (route) => { if (route.request().method() !== 'POST') return route.fallback(); net.on += 1; await new Promise((r) => { setTimeout(r, 5000); }); await route.fallback(); net.done += 1; });
    await openBox(page);
    await openBook(tab, asinOf('A', 3)); await rate(tab, asinOf('A', 3), 4);
    await expect.poll(() => net.on, WAIT).toBe(1);
    const reloaded = tab.waitForEvent('load').then(() => net.done);
    await page.bringToFront(); await page.locator('.cfm-overlay .cfm-ok').click();
    expect(await reloaded, '送り終わってから読み直す').toBe(1);
    await expectTabEmptied(page, tab);
    expect(net.on).toBe(1);
    expect(diff(files, await s.files())).toEqual(['private/notes.json', 'private/sync-stamp.json']);
    expect(JSON.parse(new Map(await s.files()).get(LIBRARY)).books).toHaveLength(5);
});
test('フォルダへ1件ずつ書いている途中: 別のタブは書き終わりを待ち、ファイルは全部読める', async ({ page, browserName }) => {
    test.skip(browserName === 'webkit', 'フォルダを選ぶ機能が無い');
    const s = await STORE.local.boot(page);
    await shape(page);
    const files = await s.files(), tab = await page.context().newPage();
    await stubPicker(tab); await bootAppForTest(tab); await settle(tab);
    await tab.evaluate(() => { const p = FileSystemFileHandle.prototype, real = p.createWritable; window.__n = 0; p.createWritable = async function (...a) { window.__n += 1; await new Promise((r) => { setTimeout(r, 4000); }); return real.apply(this, a); }; });
    await openBox(page);
    await openBook(tab, asinOf('A', 3)); await rate(tab, asinOf('A', 3), 4);
    await expect.poll(() => tab.evaluate(() => window.__n), WAIT).toBe(1);
    const t0 = Date.now(), reloaded = tab.waitForEvent('load', { timeout: 70_000 }).then(() => Date.now() - t0);
    await page.bringToFront(); await page.locator('.cfm-overlay .cfm-ok').click();
    const waited = await reloaded, writes = await s.files();
    report('フォルダへ書いている途中の別のタブ', { 読み直すまでms: waited, その時の差: diff(files, writes) });
    expect(waited, '10秒を超えても、書き終わるまで待つ').toBeGreaterThan(10_000);
    await expectTabEmptied(page, tab);
    const after = await s.files();
    expect(diff(files, after)).toEqual(['private/notes.json', 'private/sync-stamp.json']);
    after.filter(([p]) => p.endsWith('.json')).forEach(([p, c]) => expect(() => JSON.parse(c), p).not.toThrow());
});

// ===== 途中で切れた時・失敗した時 =====
test('消している途中で読み直すと、続きから消し終わる。保存先へは何も送らない', async ({ page }) => {
    const s = await STORE.hub.boot(page);
    await shape(page); await fillPlaces(page);
    const files = await s.files(), sent = s.sent();
    await page.addInitScript(() => {
        if (sessionStorage.getItem('cut1228')) return;
        const real = CacheStorage.prototype.delete;
        CacheStorage.prototype.delete = async function (k) { sessionStorage.setItem('cut1228', '1'); await new Promise((r) => { setTimeout(r, 4000); }); return real.call(this, k); };
    });
    await openBox(page); await page.locator('.cfm-overlay .cfm-ok').click();
    await page.waitForFunction(() => sessionStorage.getItem('cut1228') === '1' && !window.bookshelf?.books);
    expect(await state(page)).toBe('run');
    expect(await page.evaluate(() => localStorage.getItem('virtualBookshelf_library')), '表紙の控えが済むまで、本には触らない').toContain('Aの本1');
    await page.reload();
    await expect.poll(() => state(page).catch(() => null), WAIT).toBe('done');
    await settle(page);
    expect(JSON.stringify(await dump(page))).not.toMatch(PERSONAL);
    expect(diff(files, await s.files())).toEqual([]);
    expect(s.sent()).toBe(sent);
});

const FAULT = {
    表紙の控え: () => { CacheStorage.prototype.delete = async () => { throw new Error('壊れている'); }; },
    IndexedDB: () => { IDBObjectStore.prototype.clear = () => { throw new Error('壊れている'); }; },
    表紙の控えが消したのに残る: () => { CacheStorage.prototype.delete = async () => true; },
    IndexedDBの中身が消したのに残る: () => { IDBObjectStore.prototype.clear = function () { return this.count(); }; }
};
/** 消すページ (印が run の間) だけで fault を起こす */
const inject = (page, fault) => page.addInitScript(`if (!window.name.includes('ok1228') && /"run"/.test(localStorage.getItem('${KEY}') || '')) (${fault})();`);
for (const [name, fault] of Object.entries(FAULT)) test(`途中の失敗 (${name}): 「消しました」と出さず、保存先は変わらない。［もう一度］で消せる`, async ({ page }) => {
    await recordNotices(page);
    const s = await STORE.hub.boot(page);
    await shape(page); await fillPlaces(page);
    const files = await s.files(), sent = s.sent(), before = (await dump(page)).ls;
    await inject(page, fault);
    await wipe(page, 'failed');
    await expect(page.locator('.toast', { hasText: FAILED })).toBeVisible();
    expect(await toastsOf(page)).not.toContain(DONE);
    if (!name.includes('残る')) { // 先の置き場で失敗した時は、本も下書きも接続も、1つも消えていない
        const after = (await dump(page)).ls;
        expect(Object.keys(before).filter((k) => !(k in after))).toEqual([]);
        for (const k of ['bookshelf_art_draft_x1', 'plugin-dark-theme:on']) expect(after[k], k).toBe(before[k]);
        expect([await books(page), await destination(page)]).toEqual([5, 'hub']);
    }
    expect(diff(files, await s.files())).toEqual([]);
    expect(s.sent()).toBe(sent);
    // 直った後に開き直しても、勝手には消し始めない。［もう一度］で箱から消せる
    await page.evaluate(() => { window.name = 'ok1228'; });
    await page.locator('.toast', { hasText: FAILED }).getByRole('button', { name: 'もう一度' }).click();
    await expect(wipeBox(page)).toBeVisible();
    await page.locator('.cfm-overlay .cfm-cancel').click();
    const n = await books(page);
    await page.reload(); await settle(page);
    expect([await state(page), await books(page)]).toEqual(['failed', n]);
    await expect(page.locator('.toast', { hasText: FAILED })).toHaveCount(0);
    await wipe(page);
    expect(JSON.stringify(await dump(page))).not.toMatch(PERSONAL);
    expect(diff(files, await s.files())).toEqual([]);
});

test('localStorage の途中で失敗: 接続だけ外れて本が残る。保存先へ何も送らず、箱は「元に戻せません」と言い切らない。入り直すと保存先の本が戻る', async ({ page }) => {
    const s = await STORE.hub.boot(page);
    await shape(page);
    const files = await s.files(), sent = s.sent();
    await inject(page, () => { const real = Storage.prototype.removeItem; Storage.prototype.removeItem = function (k) { if (k === 'virtualBookshelf_library') throw new Error('壊れている'); return real.call(this, k); }; });
    await wipe(page, 'failed');
    await expect(page.locator('.toast', { hasText: FAILED })).toBeVisible();
    await page.evaluate(() => { window.name = 'ok1228'; });
    await page.reload(); await settle(page);
    expect([await state(page), await destination(page)]).toEqual(['failed', null]);
    expect(await page.evaluate(() => localStorage.getItem('virtualBookshelf_library'))).toContain('Aの本1');
    report('localStorage の途中', { 本: await books(page), 鍵: Object.keys((await dump(page)).ls) });
    const lines = await openBox(page);
    expect(lines).toContain('ログアウトした Asayake アカウントのデータは残ります。');
    expect(lines).not.toContain('保存先が未設定のため、元に戻せません。');
    await page.locator('.cfm-overlay .cfm-cancel').click();
    await page.waitForTimeout(2500);
    expect(diff(files, await s.files())).toEqual([]);
    expect(s.sent()).toBe(sent);
    await wipe(page);
    expect(JSON.stringify(await dump(page))).not.toMatch(PERSONAL);
    await STORE.hub.enter(page);
    await expect.poll(() => books(page), WAIT).toBe(5);
    expect(diff(files, await s.files()).filter((p) => !ENTRY.includes(p))).toEqual([]);
});

test('フォルダへの書き込みが10秒で終わらない時は、消さずに失敗を知らせ、止めた保存が続く', async ({ page, browserName }) => {
    test.skip(browserName === 'webkit', 'フォルダを選ぶ機能が無い');
    const s = await STORE.local.boot(page);
    await shape(page);
    await page.evaluate(() => { const p = FileSystemFileHandle.prototype, real = p.createWritable; const gate = new Promise((r) => { window.__end = r; }); window.__n = 0; p.createWritable = async function (...a) { window.__n += 1; await gate; return real.apply(this, a); }; });
    await openBook(page, asinOf('A', 3)); await rate(page, asinOf('A', 3), 4);
    await expect.poll(() => page.evaluate(() => window.__n), WAIT).toBe(1);
    await openBox(page); await page.locator('.cfm-overlay .cfm-ok').click();
    await expect(page.locator('#device-wipe-btn')).toHaveText('消しています…');
    await expect(page.locator('#device-wipe-btn')).toBeDisabled();
    await expect(page.locator('.toast', { hasText: FAILED })).toBeVisible(WAIT);
    await expect(page.locator('#device-wipe-btn')).toHaveText('消す');
    expect([await state(page), await books(page)]).toEqual([undefined, 5]);
    await page.evaluate(() => window.__end());
    await expect.poll(async () => JSON.parse(new Map(await s.files()).get('private/notes.json')).notes[asinOf('A', 3)]?.rating, WAIT).toBe(4);
    await expect.poll(() => page.evaluate(() => localStorage.getItem('virtualBookshelf_pendingSync')), WAIT).toBe(null);
});

test('消した後に「戻る」を押しても、前の人の中身は出ず、アプリは動く', async ({ page }) => {
    await STORE.hub.boot(page);
    await page.evaluate((a) => { location.hash = '#/bookshelf/all'; setTimeout(() => { location.hash = `#book/${a}`; }, 300); }, asinOf('A', 1));
    await expect(page.locator('#book-detail-pane')).toContainText('Aの本1');
    await wipe(page);
    for (let i = 0; i < 4; i += 1) {
        await page.evaluate(() => history.back());
        await page.waitForTimeout(700);
        if (!page.url().includes('index.html')) break; // アプリの外まで戻った
        await page.waitForFunction(() => window.bookshelf?.userData);
        await expect(page.locator('body')).not.toContainText(/Aの(本|ひとこと|読書ノート|記事)/);
    }
    if (!page.url().includes('index.html')) await page.goForward();
    await page.waitForFunction(() => window.bookshelf?.userData); await settle(page);
    await openSection(page, 'sync-section');
    await expect(page.locator('#device-wipe-btn')).toBeVisible();
    expect(await books(page)).toBe(0);
});
