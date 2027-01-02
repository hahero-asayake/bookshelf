// 読込 (storage.loadAll → _applyLoadedState) の応答が、読みの途中に届けた手元の編集より古い時に、手元を置き換えて消さないこと (イシュー#940)。
// 保存先の読みは「要求が来た時点の中身」を控えて遅らせて返す (読みの途中に保存が届くと、応答は保存の前の中身になる)。
// 組は4つ (記録と数は課題の記録の判定に在る):
//  C2  ハブ: 起動の読込が失敗した後、送信中に読み直しが始まり、保存が先に届いてから保存の前の中身が返る
//  G   GitHub: 同じ (tree を読んだ後に保存が届く。tree の sha が控えと同じファイルは控えの本文が使われる)
//  C1  ローカル: 起動の読み (読込の印を通らない) の途中に保存が届く
//  A2  ローカル: 起動の読みの途中に別のフォルダを選び、前のフォルダの読みが後から返る
// 期待: 手元の編集が残り、続けて書いた後も保存先に残る。A2 は選び直したフォルダの短文メモが残る。
import { test, expect } from './helpers/test-base.js';
import { expectManualAdded } from './helpers/manual-add.js';
import { bootAppForTest } from './helpers/gate-setup.js';
import { HUB_BASE, createHubStateForTest, seedHubDataForTest, seedHubLoginForTest, mockHubForTest, waitForHubStartupForTest } from './helpers/gate-hub.js';
import { createMockGitHubForTest, seedGitHubDataForTest, seedGitHubLoginForTest, mockGitHubForTest, readGitHubFileForTest } from './helpers/gate-github.js';
import { seedLocalLibraryOnceForTest, seedLocalFolderForTest } from './helpers/gate-local.js';
import { openSettingsByClick } from './helpers/settings.js';

const BOOK = 'フィクスチャの本 1';
const BOOK2 = 'フィクスチャの本 2';
const NOTES = 'private/notes.json';
const NEW_ASIN = 'B0STALE940';
const SEED_EXPORT_DATE = '2026-11-01T00:00:00.000Z';
const D = 1200; // 読みの応答を遅らせる時間 (記録では D300・D1200 とも 20/20 で消えた)

const bookButton = (page, name = BOOK) => page.getByRole('button', { name, exact: true }).first();
const memoBox = (page) => page.locator('.note-textarea[data-scope="all"]:visible').first();
const statusBar = (page) => page.locator('#app-status-bar');
const withExportDate = (json) => JSON.stringify({ ...JSON.parse(json), exportDate: SEED_EXPORT_DATE });
const notesOf = (text) => { try { const j = JSON.parse(text || '{}'); return j.notes || j; } catch (_) { return {}; } };
const localNotes = (page) => page.evaluate(() => JSON.stringify((window.bookshelf.userData || {}).notes || {}));
const localHasBook = (page, asin) => page.evaluate((a) => (window.bookshelf.books || []).some((b) => b.asin === a), asin);

// loadAll の終わった数を数える (読みの当て方を待つ合図。読みの中身は変えない)
const LOAD_COUNT_INIT = () => {
    const T = window.__stale940 = window.__stale940 || { loads: 0, done: 0 };
    let S;
    Object.defineProperty(window, 'BookshelfStorage', {
        configurable: true, get() { return S; },
        set(v) {
            S = v; const orig = v.prototype.loadAll;
            v.prototype.loadAll = async function () {
                T.loads += 1;
                try { return await orig.apply(this, arguments); } finally { T.done += 1; }
            };
        }
    });
};
const loadsDone = (page) => page.evaluate(() => (window.__stale940 ? window.__stale940.done : 0));

/** 本の短文メモを画面から書く */
async function writeMemo(page, memo, name = BOOK) {
    await bookButton(page, name).click();
    await memoBox(page).fill(memo);
}

/** 設定 → 蔵書 →「本を手動で追加」で本を1冊足す */
async function addBookByUi(page, asin, title) {
    await openSettingsByClick(page, 'library-section');
    await page.locator('#add-book-manually').click();
    await page.locator('#manual-asin').fill(asin);
    await page.locator('#manual-title').fill(title);
    await page.locator('#add-manually').click();
    await expectManualAdded(page, asin, title);
    await page.locator('#add-book-modal-close').click();
    await expect(page.locator('#add-book-modal')).not.toHaveClass(/show/);
    for (let i = 0; i < 3 && await page.locator('#settings-modal').isVisible(); i++) await page.keyboard.press('Escape');
    await expect(page.locator('#settings-modal')).toBeHidden();
}

// ===== C2 ハブ =====
test('ハブ: 読み直しの途中に保存が届いても、保存の前の中身で手元の短文メモ・★・足した本を消さない (イシュー#940 C2)', async ({ page, context }) => {
    const MEMO = '#940 C2 送信中に書いた短文メモ';
    const MEMO2 = '#940 C2 後で書いた短文メモ';
    const hub = createHubStateForTest();
    seedHubDataForTest(hub);
    const lib = hub.files.get('private/library.json');
    hub.files.set('private/library.json', { ...lib, content: withExportDate(lib.content) });
    await page.addInitScript(LOAD_COUNT_INIT);
    await seedHubLoginForTest(page, hub, { method: 'hub', library: false });
    await mockHubForTest(page, hub);
    const asin1 = JSON.parse(hub.files.get('private/library.json').content).books[0].asin;

    const cut = { on: false };
    await context.route(`${HUB_BASE}/**`, (route) => (cut.on ? route.abort('internetdisconnected') : route.fallback()));
    await bootAppForTest(page);
    await waitForHubStartupForTest(page);
    cut.on = true;
    await page.reload();
    await expect(statusBar(page)).toContainText('Asayake アカウントから読み込めず', { timeout: 15000 });

    // 保存 (まとめ保存の POST) を握る。読みの GET は要求の時点の中身を控えて D ms 後に返す
    // post: 'fail' = 503 で落とす (編集を未反映のまま溜める)・'hold' = 握る
    const ctl = { post: 'fail', held: [], delay: 0, notesAsked: 0, notesServed: 0 };
    await page.route(`${HUB_BASE}/data/**`, async (route) => {
        const req = route.request();
        const u = req.url().split('/data/')[1];
        if (req.method() === 'POST' && u.startsWith('batch') && ctl.post === 'fail') return route.fulfill({ status: 503, body: 'offline (e2e)' });
        if (req.method() === 'POST' && u.startsWith('batch') && ctl.post === 'hold') {
            await new Promise((r) => ctl.held.push(r));
            return route.fallback();
        }
        if (req.method() !== 'GET' || !ctl.delay || !u.startsWith('private/') || u.includes('?')) return route.fallback();
        const p = decodeURIComponent(u);
        const e = hub.files.get(p);
        const snap = e ? { content: e.content, etag: e.etag } : null;
        if (p === NOTES) ctl.notesAsked += 1;
        await new Promise((r) => setTimeout(r, ctl.delay));
        if (p === NOTES) ctl.notesServed += 1;
        if (!snap) return route.fulfill({ status: 404 });
        return route.fulfill({ status: 200, headers: { ETag: snap.etag, 'Access-Control-Expose-Headers': 'ETag' }, body: snap.content, contentType: 'text/plain' });
    });
    cut.on = false;

    // 3つの編集を1回の保存に載せる: 本の追加と短文メモは送信を落として溜め、★を付けた保存の送信を握る
    await addBookByUi(page, NEW_ASIN, '#940 読みの途中に足した本');
    await writeMemo(page, MEMO);
    await expect.poll(() => page.evaluate(() => localStorage.getItem('virtualBookshelf_pendingSync')), { timeout: 10000 }).toBe('1');
    ctl.post = 'hold';
    await page.locator('#book-detail-pane .star-rating .star[data-rating="4"]').first().click();
    await expect.poll(() => ctl.held.length, { timeout: 15000, message: '保存の送信が始まる' }).toBeGreaterThan(0);

    // 読み直し (電波が戻った) → notes.json の要求が来た後に保存を通す → 保存の前の中身が後から返る
    const before = await loadsDone(page);
    ctl.delay = D;
    await page.evaluate(() => window.dispatchEvent(new Event('online')));
    await expect.poll(() => ctl.notesAsked, { timeout: 15000, message: '読み直しが notes.json を読む' }).toBeGreaterThan(0);
    ctl.post = 'pass';
    ctl.held.splice(0).forEach((r) => r());
    await expect.poll(() => String((hub.files.get(NOTES) || {}).content).includes(MEMO), { timeout: 10000, message: '保存が届く' }).toBe(true);
    await expect.poll(() => ctl.notesServed, { timeout: 15000, message: '遅らせた読みが返る' }).toBeGreaterThan(0);
    await expect.poll(() => loadsDone(page), { timeout: 15000, message: '読み直しが終わる' }).toBeGreaterThan(before);
    ctl.delay = 0;

    // 手元に3つとも残る (読み直しは当て終わっている。3つを分けて見る)
    const mine = await localNotes(page);
    expect.soft(mine, '手元の短文メモ').toContain(MEMO);
    expect.soft(notesOf(mine)[asin1]?.rating, '手元の★').toBe(4);
    expect.soft(await localHasBook(page, NEW_ASIN), '手元の足した本').toBe(true);
    expect(test.info().errors, '手元に3つとも残る').toHaveLength(0);

    // 続けて別の本に書いた後も、保存先に3つとも残る
    await writeMemo(page, MEMO2, BOOK2);
    await expect.poll(() => String((hub.files.get(NOTES) || {}).content).includes(MEMO2), { timeout: 15000 }).toBe(true);
    const hubNotes = notesOf(hub.files.get(NOTES).content);
    expect(JSON.stringify(hubNotes), '保存先の短文メモ').toContain(MEMO);
    expect(hubNotes[asin1]?.rating, '保存先の★').toBe(4);
    expect(hub.files.get('private/library.json').content, '保存先の足した本').toContain(NEW_ASIN);
});

// ===== G GitHub =====
test('GitHub: 読み直しの途中に保存が届いても、保存の前の中身で手元の短文メモを消さない (イシュー#940 G)', async ({ page, context }) => {
    const MEMO = '#940 G 送信中に書いた短文メモ';
    const MEMO2 = '#940 G 後で書いた短文メモ';
    const gh = createMockGitHubForTest();
    seedGitHubDataForTest(gh);
    const libSha = gh.trees.get(gh.commits.get(gh.head).tree).get('private/library.json');
    gh.blobs.set(libSha, withExportDate(gh.blobs.get(libSha)));
    await page.addInitScript(LOAD_COUNT_INIT);
    await seedGitHubLoginForTest(page, gh);
    await mockGitHubForTest(page, gh);
    const cut = { on: false };
    await context.route('https://api.github.com/**', (route) => (cut.on ? route.abort('internetdisconnected') : route.fallback()));
    await bootAppForTest(page);
    await waitForHubStartupForTest(page);
    cut.on = true;
    await page.reload();
    await expect(statusBar(page)).toContainText('GitHub から読み込めず', { timeout: 15000 });

    // 書き込み (GET 以外) を握る。読み直しの contents の GET は要求の時点の中身を控えて D ms 後に返す
    const ctl = { holdPost: true, held: [], delay: 0, treeAsked: 0, served: 0 };
    await page.route('https://api.github.com/**', async (route) => {
        const req = route.request();
        const p = new URL(req.url()).pathname.replace(/^\/repos\/[^/]+\/[^/]+/, '');
        if (req.method() !== 'GET' && ctl.holdPost) {
            await new Promise((r) => ctl.held.push(r));
            return route.fallback();
        }
        if (req.method() !== 'GET' || !ctl.delay) return route.fallback();
        if (p.startsWith('/git/trees/')) ctl.treeAsked += 1;
        if (!p.startsWith('/contents/private/')) return route.fallback();
        const fp = decodeURIComponent(p.slice('/contents/'.length));
        const sha = gh.trees.get(gh.commits.get(gh.head).tree).get(fp);
        const text = sha ? gh.blobs.get(sha) : null;
        await new Promise((r) => setTimeout(r, ctl.delay));
        ctl.served += 1;
        if (!sha) return route.fulfill({ status: 404, json: { message: 'Not Found' } });
        return route.fulfill({ json: { type: 'file', path: fp, name: fp.split('/').pop(), sha, size: Buffer.byteLength(text, 'utf8'), encoding: 'base64', content: Buffer.from(text, 'utf-8').toString('base64') } });
    });
    cut.on = false;

    await writeMemo(page, MEMO);
    await expect.poll(() => ctl.held.length, { timeout: 15000, message: '保存の送信が始まる' }).toBeGreaterThan(0);
    const before = await loadsDone(page);
    ctl.delay = D;
    await page.evaluate(() => window.dispatchEvent(new Event('online')));
    await expect.poll(() => ctl.treeAsked, { timeout: 15000, message: '読み直しが tree を読む' }).toBeGreaterThan(0);
    ctl.holdPost = false;
    ctl.held.splice(0).forEach((r) => r());
    await expect.poll(() => String(readGitHubFileForTest(gh, NOTES) || '').includes(MEMO), { timeout: 10000, message: '保存が届く' }).toBe(true);
    await expect.poll(() => ctl.served, { timeout: 15000, message: '遅らせた読みが返る' }).toBeGreaterThan(0);
    await expect.poll(() => loadsDone(page), { timeout: 15000, message: '読み直しが終わる' }).toBeGreaterThan(before);
    ctl.delay = 0;

    await expect.poll(() => localNotes(page), { timeout: 5000, message: '手元の短文メモ' }).toContain(MEMO);
    await writeMemo(page, MEMO2, BOOK2);
    await expect.poll(() => String(readGitHubFileForTest(gh, NOTES) || '').includes(MEMO2), { timeout: 15000 }).toBe(true);
    expect(String(readGitHubFileForTest(gh, NOTES)), '保存先の短文メモ').toContain(MEMO);
});

// ===== ローカル (C1・A2) =====
// フォルダは OPFS の本物。読みの途中の getFile だけ、呼んだ時点の中身を控えて遅らせる (sessionStorage stale940D)。
// stale940SlowDir のフォルダの読みだけ、さらに stale940SlowMs 遅らせる (A2)
const STALE_LOCAL_INIT = () => {
    window.showDirectoryPicker = async () => {
        const root = await navigator.storage.getDirectory();
        return root.getDirectoryHandle(sessionStorage.getItem('stale940Dir') || 'gate-local', { create: true });
    };
    const T = window.__stale940 = { loads: 0, done: 0 };
    let loading = 0;
    const og = FileSystemFileHandle.prototype.getFile;
    FileSystemFileHandle.prototype.getFile = async function () {
        const d = Number(sessionStorage.getItem('stale940D') || 0);
        const f = await og.call(this);
        if (!loading || !d) return f;
        const txt = await f.text();
        let extra = 0;
        const slowDir = sessionStorage.getItem('stale940SlowDir');
        if (slowDir) {
            const path = await (await navigator.storage.getDirectory()).resolve(this);
            if (path && path[0] === slowDir) extra = Number(sessionStorage.getItem('stale940SlowMs') || 0);
        }
        await new Promise((r) => setTimeout(r, d + extra));
        return new File([txt], f.name, { lastModified: f.lastModified, type: f.type });
    };
    let S;
    Object.defineProperty(window, 'BookshelfStorage', {
        configurable: true, get() { return S; },
        set(v) {
            S = v; const orig = v.prototype.loadAll;
            v.prototype.loadAll = async function () {
                T.loads += 1; loading += 1;
                try { return await orig.apply(this, arguments); } finally { loading -= 1; T.done += 1; }
            };
        }
    });
};
const readFolder = (page, dir, filePath) => page.evaluate(async ([name, fp]) => {
    try {
        let d = await (await navigator.storage.getDirectory()).getDirectoryHandle(name);
        const parts = fp.split('/');
        for (const p of parts.slice(0, -1)) d = await d.getDirectoryHandle(p);
        const fh = await d.getFileHandle(parts[parts.length - 1]);
        return await (await FileSystemFileHandle.prototype.getFile.call(fh)).text();
    } catch (_) { return ''; }
}, [dir, filePath]);
const writeFolder = (page, dir, filePath, text) => page.evaluate(async ([name, fp, body]) => {
    let d = await (await navigator.storage.getDirectory()).getDirectoryHandle(name, { create: true });
    const parts = fp.split('/');
    for (const p of parts.slice(0, -1)) d = await d.getDirectoryHandle(p, { create: true });
    const w = await (await d.getFileHandle(parts[parts.length - 1], { create: true })).createWritable();
    await w.write(body); await w.close();
}, [dir, filePath, text]);
async function setupLocal(page) {
    await page.addInitScript(STALE_LOCAL_INIT);
    await seedLocalLibraryOnceForTest(page);
    await bootAppForTest(page);
    await seedLocalFolderForTest(page, 'gate-local');
    await page.evaluate(() => window.bookshelf.selectObsidianFolder());
    await expect(page.getByText('「gate-local」から 5 冊を読み込みました。')).toBeVisible();
}

test('ローカル: 起動の読みの途中に保存が届いても、保存の前の中身で手元の短文メモを消さない (イシュー#940 C1)', async ({ page }) => {
    const MEMO = '#940 C1 読みの途中に書いた短文メモ';
    const MEMO2 = '#940 C1 後で書いた短文メモ';
    await setupLocal(page);
    await page.evaluate((d) => sessionStorage.setItem('stale940D', String(d)), D);
    await page.reload();
    await writeMemo(page, MEMO);
    // タブを離れる (離れる時の送り出しで、保存が読みの途中に届く)
    await page.evaluate(() => {
        Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' });
        document.dispatchEvent(new Event('visibilitychange'));
        setTimeout(() => { delete document.visibilityState; }, 50);
    });
    await expect.poll(() => readFolder(page, 'gate-local', NOTES), { timeout: 10000, message: '保存がフォルダに届く' }).toContain(MEMO);
    await expect.poll(() => loadsDone(page), { timeout: 20000, message: '起動の読みが終わる' }).toBeGreaterThan(0);
    await page.evaluate(() => sessionStorage.setItem('stale940D', '0'));

    await expect.poll(() => localNotes(page), { timeout: 5000, message: '手元の短文メモ' }).toContain(MEMO);
    await writeMemo(page, MEMO2, BOOK2);
    await expect.poll(() => readFolder(page, 'gate-local', NOTES), { timeout: 10000 }).toContain(MEMO2);
    expect(await readFolder(page, 'gate-local', NOTES), 'フォルダの短文メモ').toContain(MEMO);
});

test('ローカル: 起動の読みの途中に別のフォルダを選び、前のフォルダの読みが後から返っても、選んだフォルダの中身を書き潰さない (イシュー#940 A2)', async ({ page }) => {
    const MEMO_B = '#940 A2 フォルダBに在る短文メモ';
    const MEMO2 = '#940 A2 後で書いた短文メモ';
    await setupLocal(page);
    await seedLocalFolderForTest(page, 'gate-local-b');
    const lib = JSON.parse(await readFolder(page, 'gate-local-b', 'private/library.json'));
    const nb = JSON.parse(await readFolder(page, 'gate-local-b', NOTES) || '{}');
    const target = nb.notes ? nb.notes : nb;
    target[lib.books[0].asin] = { ...(target[lib.books[0].asin] || {}), memo: MEMO_B };
    await writeFolder(page, 'gate-local-b', NOTES, JSON.stringify(nb));
    // 前のフォルダ (gate-local) の読みだけ、さらに 600ms 遅らせる (新しいフォルダの読みが先に返る)
    await page.evaluate((d) => {
        sessionStorage.setItem('stale940D', String(d));
        sessionStorage.setItem('stale940SlowDir', 'gate-local');
        sessionStorage.setItem('stale940SlowMs', '600');
    }, 300);
    await page.reload();
    await expect.poll(() => page.evaluate(() => (window.__stale940 ? window.__stale940.loads : 0)), { timeout: 8000 }).toBeGreaterThan(0);
    // 起動の読みの途中に、別のフォルダを選ぶ (設定の「フォルダを選ぶ」と同じ入口)
    await page.evaluate(() => { sessionStorage.setItem('stale940Dir', 'gate-local-b'); return window.bookshelf.selectObsidianFolder(); });
    await expect.poll(() => loadsDone(page), { timeout: 20000, message: '2本の読みが終わる' }).toBeGreaterThan(1);
    await page.evaluate(() => sessionStorage.setItem('stale940D', '0'));

    await expect.poll(() => localNotes(page), { timeout: 5000, message: '手元はフォルダBの中身' }).toContain(MEMO_B);
    await writeMemo(page, MEMO2, BOOK2);
    await expect.poll(() => readFolder(page, 'gate-local-b', NOTES), { timeout: 10000 }).toContain(MEMO2);
    expect(await readFolder(page, 'gate-local-b', NOTES), 'フォルダBの短文メモ').toContain(MEMO_B);
});
