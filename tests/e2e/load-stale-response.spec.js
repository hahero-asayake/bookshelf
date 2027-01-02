// 読込 (storage.loadAll → _applyLoadedState) の応答が、読みの途中に届けた手元の編集より古い時に、手元を置き換えて消さないこと (イシュー#940)。
// 保存先の読みは「要求が来た時点の中身」を控えて遅らせて返す (読みの途中に保存が届くと、応答は保存の前の中身になる)。
// 組は4つ (記録と数は課題の記録の判定に在る):
//  C2  ハブ: 保存の時に保存先が空に見えて始めた読み直しが失敗した後、送信中に次の読み直しが始まり、保存が先に届いてから保存の前の中身が返る
//      (読込が1回も通っていないページは保存の口で止まり、保存と読み直しが重ならない・イシュー#1166。重なるのは、読込が1回通ったページのこの道だけ・イシュー#1209)
//  G   GitHub: 同じ (tree を読んだ後に保存が届く。tree の sha が控えと同じファイルは控えの本文が使われる)
//  C1  ローカル: 起動の読み (読込の印を通らない) の途中に保存が届く
//  A2  ローカル: 起動の読みの途中に別のフォルダを選び、前のフォルダの読みが後から返る
// 期待: 手元の編集が残り、続けて書いた後も保存先に残る。A2 は選び直したフォルダの短文メモが残る。
import { test, expect } from './helpers/test-base.js';
import { expectManualAdded } from './helpers/manual-add.js';
import { bootAppForTest } from './helpers/gate-setup.js';
import { HUB_BASE, createHubStateForTest, seedHubDataForTest, seedHubLoginForTest, mockHubForTest, waitForHubStartupForTest } from './helpers/gate-hub.js';
import { createMockGitHubForTest, seedGitHubDataForTest, seedGitHubLoginForTest, mockGitHubForTest, readGitHubFileForTest } from './helpers/gate-github.js';
import { seedLocalLibraryOnceForTest, seedLocalFolderForTest, chooseFolderForTest } from './helpers/gate-local.js';
import { openSettingsByClick } from './helpers/settings.js';

const BOOK = 'フィクスチャの本 1';
const BOOK2 = 'フィクスチャの本 2';
const NOTES = 'private/notes.json';
const NEW_ASIN = 'B0STALE940';
const SEED_EXPORT_DATE = '2026-11-01T00:00:00.000Z';
const D = 1200; // 読みの応答を遅らせる時間 (C1。記録では D300・D1200 とも 20/20 で消えた)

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

// C2・G の場面を作る。ctl.net: 'empty' = 保存の口の形の見分け (detectFormat) に「何も無い」と答え、最後の1本 (library.json) を返したら
// 通信を切る / 'cut' = 切れている / 'ok' = 届く。戻った時、通信は届くが、アプリはまだ知らない (読込の失敗の印が立ったまま)
async function failRereadAfterEmpty(page, ctl, failedText, memo) {
    ctl.net = 'empty';
    await writeMemo(page, memo, BOOK2);
    await expect(statusBar(page)).toContainText(failedText, { timeout: 15000 });
    ctl.net = 'ok';
}

// 読み直しの応答を、試験が決めた時まで返さない口 (C2・G)。返すのは、閉めた時点の保存先の中身 (old)。時間で遅らせると、保存が長引いた時に
// 古い応答が先に当たり、未反映の印が残っているだけで手元が残る＝守りが無くても緑になる (イシュー#1209)
function makeReadGate() {
    const g = { old: null, closed: false, waiting: [] };
    g.close = (old) => { g.old = old; g.closed = true; };
    g.open = () => { g.closed = false; g.waiting.splice(0).forEach((r) => r()); };
    g.pass = () => (g.closed ? new Promise((r) => g.waiting.push(r)) : Promise.resolve());
    return g;
}
// 落とした送信の自動の再試行を止める (握った送信の後に、別の保存が控えていない形にする)
const NO_AUTO_RETRY = () => localStorage.setItem('bookshelf.flag.syncRetryDelaysMs', '[60000,60000,60000]');
// 保存の成功をアプリが受け取った (未反映の印が消えた)
const expectSaved = (page) => expect.poll(() => page.evaluate(() => localStorage.getItem('virtualBookshelf_pendingSync')), { timeout: 15000, message: '保存の成功をアプリが受け取る' }).toBeNull();

// ===== C2 ハブ =====
test('ハブ: 読み直しの途中に保存が届いても、保存の前の中身で手元の短文メモ・★・足した本を消さない (イシュー#940 C2)', async ({ page }) => {
    const MEMO0 = '#940 C2 はじめに書いた短文メモ';
    const MEMO = '#940 C2 送信中に書いた短文メモ';
    const MEMO2 = '#940 C2 後で書いた短文メモ';
    const hub = createHubStateForTest();
    seedHubDataForTest(hub);
    const lib = hub.files.get('private/library.json');
    hub.files.set('private/library.json', { ...lib, content: withExportDate(lib.content) });
    await page.addInitScript(LOAD_COUNT_INIT);
    await page.addInitScript(NO_AUTO_RETRY);
    await seedHubLoginForTest(page, hub, { method: 'hub', library: false });
    await mockHubForTest(page, hub);
    const asin1 = JSON.parse(hub.files.get('private/library.json').content).books[0].asin;

    await bootAppForTest(page);
    await waitForHubStartupForTest(page);

    // 保存 (まとめ保存の POST) を握る。読み直しの GET は gate を開けるまで返さない
    // 握るのは、短文メモと★の両方が入った送信だけ。それより前の送信は 503 で落とす (編集を未反映のまま溜める)。pass にした後は全部通す
    const ctl = { net: 'ok', pass: false, held: [], notesAsked: 0 };
    const gate = makeReadGate();
    await page.route(`${HUB_BASE}/data/**`, async (route) => {
        const req = route.request();
        const u = req.url().split('/data/')[1];
        if (ctl.net === 'empty' && ['GET', 'HEAD'].includes(req.method())) {
            if (u === 'library.json') ctl.net = 'cut';
            return route.fulfill({ status: 404 });
        }
        if (ctl.net === 'cut') return route.abort('internetdisconnected');
        if (req.method() === 'POST' && u.startsWith('batch') && !ctl.pass) {
            const sent = notesOf(((JSON.parse(req.postData() || '{}').entries || []).find((e) => e.path === NOTES) || {}).content);
            if (!JSON.stringify(sent).includes(MEMO) || sent[asin1]?.rating !== 4) return route.fulfill({ status: 503, body: 'offline (e2e)' });
            await new Promise((r) => ctl.held.push(r));
            return route.fallback();
        }
        if (req.method() !== 'GET' || !gate.old || !u.startsWith('private/') || u.includes('?')) return route.fallback();
        const p = decodeURIComponent(u);
        const snap = gate.old.get(p);
        if (p === NOTES) ctl.notesAsked += 1;
        await gate.pass();
        if (!snap) return route.fulfill({ status: 404 });
        return route.fulfill({ status: 200, headers: { ETag: snap.etag, 'Access-Control-Expose-Headers': 'ETag' }, body: snap.content, contentType: 'text/plain' });
    });
    await failRereadAfterEmpty(page, ctl, 'Asayake アカウントから読み込めず', MEMO0);

    // 3つの編集を1回の保存に載せる: 本の追加と短文メモは送信を落として溜め、★を付けた保存の送信を握る
    await addBookByUi(page, NEW_ASIN, '#940 読みの途中に足した本');
    await writeMemo(page, MEMO);
    await page.locator('#book-detail-pane .star-rating .star[data-rating="4"]').first().click();
    await expect.poll(() => ctl.held.length, { timeout: 15000, message: '保存の送信が始まる' }).toBeGreaterThan(0);

    // 読み直し (電波が戻った) → notes.json の要求が来た後に保存を通す → 保存の成功をアプリが受け取った後に、保存の前の中身が返る
    const before = await loadsDone(page);
    gate.close(new Map(hub.files));
    await page.evaluate(() => window.dispatchEvent(new Event('online')));
    await expect.poll(() => ctl.notesAsked, { timeout: 15000, message: '読み直しが notes.json を読む' }).toBeGreaterThan(0);
    ctl.pass = true;
    ctl.held.splice(0).forEach((r) => r());
    await expect.poll(() => String((hub.files.get(NOTES) || {}).content).includes(MEMO), { timeout: 10000, message: '保存が届く' }).toBe(true);
    await expectSaved(page);
    expect(await loadsDone(page), '読み直しはまだ終わっていない').toBe(before);
    gate.open();
    await expect.poll(() => loadsDone(page), { timeout: 15000, message: '読み直しが終わる' }).toBeGreaterThan(before);
    gate.old = null;

    // 手元に3つとも残る (読み直しは当て終わっている。3つを分けて見る)
    const mine = await localNotes(page);
    expect.soft(mine, '手元の短文メモ').toContain(MEMO);
    expect.soft(mine, '手元の、はじめに書いた短文メモ').toContain(MEMO0);
    expect.soft(notesOf(mine)[asin1]?.rating, '手元の★').toBe(4);
    expect.soft(await localHasBook(page, NEW_ASIN), '手元の足した本').toBe(true);
    expect(test.info().errors, '手元に全部残る').toHaveLength(0);

    // 続けて別の本に書いた後も、保存先に3つとも残る
    await writeMemo(page, MEMO2, BOOK2);
    await expect.poll(() => String((hub.files.get(NOTES) || {}).content).includes(MEMO2), { timeout: 15000 }).toBe(true);
    const hubNotes = notesOf(hub.files.get(NOTES).content);
    expect(JSON.stringify(hubNotes), '保存先の短文メモ').toContain(MEMO);
    expect(hubNotes[asin1]?.rating, '保存先の★').toBe(4);
    expect(hub.files.get('private/library.json').content, '保存先の足した本').toContain(NEW_ASIN);
});

// ===== G GitHub =====
test('GitHub: 読み直しの途中に保存が届いても、保存の前の中身で手元の短文メモを消さない (イシュー#940 G)', async ({ page }) => {
    const MEMO0 = '#940 G はじめに書いた短文メモ';
    const MEMO = '#940 G 送信中に書いた短文メモ';
    const MEMO2 = '#940 G 後で書いた短文メモ';
    const gh = createMockGitHubForTest();
    seedGitHubDataForTest(gh);
    const libSha = gh.trees.get(gh.commits.get(gh.head).tree).get('private/library.json');
    gh.blobs.set(libSha, withExportDate(gh.blobs.get(libSha)));
    await page.addInitScript(LOAD_COUNT_INIT);
    await page.addInitScript(NO_AUTO_RETRY);
    await seedGitHubLoginForTest(page, gh);
    await mockGitHubForTest(page, gh);
    await bootAppForTest(page);
    await waitForHubStartupForTest(page);

    // ref を進める1本 (保存が届く所) を、短文メモの入った保存の時だけ握る。ほかの保存は 503 で落とす。pass にした後は全部通す。読み直しの contents の GET は gate を開けるまで返さない (old は commit の sha)
    const ctl = { net: 'ok', pass: false, held: [], treeAsked: 0, restAsked: 0 };
    const gate = makeReadGate();
    await page.route('https://api.github.com/**', async (route) => {
        const req = route.request();
        const p = new URL(req.url()).pathname.replace(/^\/repos\/[^/]+\/[^/]+/, '');
        if (ctl.net === 'empty' && req.method() === 'GET' && p.startsWith('/contents/')) {
            if (p === '/contents/library.json') ctl.net = 'cut';
            return route.fulfill({ status: 404, json: { message: 'Not Found' } });
        }
        if (ctl.net === 'cut') return route.abort('internetdisconnected');
        if (req.method() === 'PATCH' && p.startsWith('/git/refs/heads/') && !ctl.pass) {
            const notes = gh.blobs.get(gh.trees.get(gh.commits.get(req.postDataJSON().sha).tree).get(NOTES));
            if (!String(notes).includes(MEMO)) return route.fulfill({ status: 503, json: { message: 'offline (e2e)' } });
            await new Promise((r) => ctl.held.push(r));
            return route.fallback();
        }
        if (req.method() !== 'GET' || !gate.old) return route.fallback();
        if (p.startsWith('/git/trees/')) ctl.treeAsked += 1;
        if (!p.startsWith('/contents/private/')) return route.fallback();
        const fp = decodeURIComponent(p.slice('/contents/'.length));
        const sha = gh.trees.get(gh.commits.get(gate.old).tree).get(fp);
        const text = sha ? gh.blobs.get(sha) : null;
        if (ctl.treeAsked) { ctl.restAsked += 1; await gate.pass(); } // 形の見分け (tree の前の1本) は止めない
        if (!sha) return route.fulfill({ status: 404, json: { message: 'Not Found' } });
        return route.fulfill({ json: { type: 'file', path: fp, name: fp.split('/').pop(), sha, size: Buffer.byteLength(text, 'utf8'), encoding: 'base64', content: Buffer.from(text, 'utf-8').toString('base64') } });
    });
    await failRereadAfterEmpty(page, ctl, 'GitHub から読み込めず', MEMO0);

    await writeMemo(page, MEMO);
    await expect.poll(() => ctl.held.length, { timeout: 15000, message: '保存の送信が始まる' }).toBeGreaterThan(0);
    const before = await loadsDone(page);
    gate.close(gh.head);
    await page.evaluate(() => window.dispatchEvent(new Event('online')));
    await expect.poll(() => ctl.treeAsked, { timeout: 15000, message: '読み直しが tree を読む' }).toBeGreaterThan(0);
    await expect.poll(() => ctl.restAsked, { timeout: 15000, message: 'tree に無いファイルを読みに来る (控えの本文は読み終えている)' }).toBeGreaterThan(0);
    ctl.pass = true;
    ctl.held.splice(0).forEach((r) => r());
    await expect.poll(() => String(readGitHubFileForTest(gh, NOTES) || '').includes(MEMO), { timeout: 10000, message: '保存が届く' }).toBe(true);
    await expectSaved(page);
    expect(await loadsDone(page), '読み直しはまだ終わっていない').toBe(before);
    gate.open();
    await expect.poll(() => loadsDone(page), { timeout: 15000, message: '読み直しが終わる' }).toBeGreaterThan(before);
    gate.old = null;

    await expect.poll(() => localNotes(page), { timeout: 5000, message: '手元の短文メモ' }).toContain(MEMO);
    expect(await localNotes(page), '手元の、はじめに書いた短文メモ').toContain(MEMO0);
    await writeMemo(page, MEMO2, BOOK2);
    await expect.poll(() => String(readGitHubFileForTest(gh, NOTES) || '').includes(MEMO2), { timeout: 15000 }).toBe(true);
    expect(String(readGitHubFileForTest(gh, NOTES)), '保存先の短文メモ').toContain(MEMO);
});

// ===== 読込に失敗したページ (ハブ) =====
// 古い応答は出てこない。読込が1回も通っていないページの保存は止まり、先に読み直す (イシュー#1166)。その読み直しが手元を置き換えない事を見る (イシュー#1209)
test('ハブ: 起動の読込に失敗したページで足した本・短文メモ・★が、保存の時に始まる読み直しの後も、手元と保存先に残る (イシュー#1209)', async ({ page, context }) => {
    const MEMO = '#1209 読込に失敗したページで書いた短文メモ';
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
    const before = await loadsDone(page);
    cut.on = false; // 通信は届くが、online は来ない (アプリは保存の時に気づく)

    await addBookByUi(page, NEW_ASIN, '#1209 読込に失敗したページで足した本');
    await writeMemo(page, MEMO);
    await page.locator('#book-detail-pane .star-rating .star[data-rating="4"]').first().click();
    await expect.poll(() => loadsDone(page), { timeout: 15000, message: '保存の時に読み直す' }).toBeGreaterThan(before);

    const saved = () => {
        const text = (hub.files.get(NOTES) || {}).content;
        return { memo: String(text).includes(MEMO), star: notesOf(text)[asin1]?.rating, book: hub.files.get('private/library.json').content.includes(NEW_ASIN) };
    };
    await expect.poll(saved, { timeout: 15000, message: '保存先に3つとも届く' }).toEqual({ memo: true, star: 4, book: true });
    const mine = await localNotes(page);
    expect({ memo: mine.includes(MEMO), star: notesOf(mine)[asin1]?.rating, book: await localHasBook(page, NEW_ASIN) }, '手元に3つとも残る').toEqual({ memo: true, star: 4, book: true });
    await expect(statusBar(page), '読込の失敗の帯が消える').not.toContainText('読み込めず');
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
    await chooseFolderForTest(page);
    await expect(page.getByText('保存先をこの端末のフォルダに変更しました。')).toBeVisible();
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
    await page.evaluate(() => { sessionStorage.setItem('stale940Dir', 'gate-local-b'); });
    await chooseFolderForTest(page); // 決めると読み直すので、前のフォルダの読みは、読み直す前のページで終わる (イシュー#1208)
    await expect.poll(() => loadsDone(page), { timeout: 20000, message: '選んだフォルダの読みが終わる' }).toBeGreaterThan(0);
    await page.evaluate(() => sessionStorage.setItem('stale940D', '0'));

    await expect.poll(() => localNotes(page), { timeout: 5000, message: '手元はフォルダBの中身' }).toContain(MEMO_B);
    await writeMemo(page, MEMO2, BOOK2);
    await expect.poll(() => readFolder(page, 'gate-local-b', NOTES), { timeout: 10000 }).toContain(MEMO2);
    expect(await readFolder(page, 'gate-local-b', NOTES), 'フォルダBの短文メモ').toContain(MEMO_B);
});
