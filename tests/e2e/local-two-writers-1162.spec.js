// イシュー#1162: 保存先が「この端末のフォルダ」の時も、別の端末・外のエディタが先に書いた分を黙って上書きしない。
// 箱は今ある物をそのまま使う: 読書ノート＝#memo-conflict-dialog・まとめ保存 (ひとこと・本棚など)＝#sync-conflict-dialog。字は js/bookshelf.js の CONFLICT_DIALOG から読む。
// フォルダはブラウザの中の本物のフォルダ (OPFS・helpers/gate-local.js)。相手の書き込みは、そのファイルを直に書き換えて作る。
// フォルダの保存先は PC の Chrome/Edge だけなので webkit では流さない。390 は窓を細くした PC
import { test, expect } from './helpers/test-base.js';
import { readFileSync } from 'node:fs';
import { bootAppForTest } from './helpers/gate-setup.js';
import { stubFolderPickerForTest, seedLocalLibraryOnceForTest, seedLocalFolderForTest, connectLocalFolderForTest } from './helpers/gate-local.js';
import { openBookMemoInAppEditor, waitForBookMemoEditor, setBookMemoValue, getBookMemoValue, pressBookMemoBack, closeBookMemo, bookMemoStatus, bookMemoActButton } from './helpers/book-memo.js';
import { pressAddShelf } from './helpers/add-shelf.js';
import { leaveShelves } from './helpers/shelves-page.js';
import { fillArtTitle, flushArtSaveAndRemote } from './helpers/art-editor.js';
import { writePinnedMemo } from './helpers/pinned-memo.js';

const ASIN = 'B000000001';
const BOOK = 'フィクスチャの本 1';
const FILE = `${ASIN}__フィクスチャの本_1.md`;
const PATH = `private/books/${FILE}`;
const NOTES = 'private/notes.json';
const ALL = 'private/bookshelves/all.json';
const PINNED = 'plugins/widget-pack/data/pinned-memo.json';
const BASE = '前の行';
const MINE = '前の行\nAの行';
const THEIRS = '前の行\nBの行';
const STOPPED = '未保存'; // 止まっている間、上の帯に出たままの字。横に［どちらを残すか選ぶ］ (イシュー#1173)

const src = readFileSync(new URL('../../js/bookshelf.js', import.meta.url), 'utf-8');
const DEF = new Function(`${src.slice(src.indexOf('const CONFLICT_DIALOG'), src.indexOf('\n});', src.indexOf('const CONFLICT_DIALOG')) + 4)}; return CONFLICT_DIALOG;`)();
const labelOf = (v) => DEF.choices.find((c) => c.value === v).label;

// フォルダの中を直に触る (相手の端末・外のエディタの代わり)。op: 'read' (無ければ null) | 'write' | 'remove'
const folder = (page, op, path, text) => page.evaluate(async ([op, path, text]) => {
    const parts = path.split('/');
    try {
        let dir = await (await navigator.storage.getDirectory()).getDirectoryHandle('gate-local', { create: true });
        for (const d of parts.slice(0, -1)) dir = await dir.getDirectoryHandle(d, { create: op === 'write' });
        if (op === 'remove') { await dir.removeEntry(parts.at(-1)); return null; }
        const fh = await dir.getFileHandle(parts.at(-1), { create: op === 'write' });
        if (op === 'write') { const w = await fh.createWritable(); await w.write(text); await w.close(); return null; }
        return await (await fh.getFile()).text();
    } catch (e) {
        if (op === 'read' && e.name === 'NotFoundError') return null;
        throw e;
    }
}, [op, path, text ?? null]);
const bodyOf = (text) => (text == null ? null : text.replace(/^---\n[\s\S]*?\n---\n+/, '').trim());
const memoFile = async (page) => bodyOf(await folder(page, 'read', PATH));
const shortMemo = async (page, asin = ASIN) => { try { return (JSON.parse(await folder(page, 'read', NOTES)).notes[asin] || {}).memo; } catch (_) { return null; } };
const theyWriteShortMemo = async (page, text, asin = ASIN) => {
    const n = JSON.parse(await folder(page, 'read', NOTES));
    n.notes[asin] = { ...n.notes[asin], memo: text };
    await folder(page, 'write', NOTES, JSON.stringify(n, null, 2));
};

// 出た箱と失敗の知らせを、出た順に控える (読み込み直しをまたぐ)
const recordAlarms = (page) => page.addInitScript(() => {
    const note = (x) => sessionStorage.setItem('alarms1162', JSON.stringify([...JSON.parse(sessionStorage.getItem('alarms1162') || '[]'), x]));
    const look = (el) => {
        if (el.nodeType !== 1) return;
        for (const e of [el, ...el.querySelectorAll('.conflict-dialog, .toast-error, [data-sync-failure]')]) {
            if (e.matches('.conflict-dialog')) note(e.id);
            else if (e.matches('.toast-error, [data-sync-failure]')) note(e.textContent.trim());
        }
    };
    new MutationObserver((ms) => ms.forEach((m) => m.addedNodes.forEach(look))).observe(document, { childList: true, subtree: true });
});
const alarms = (page) => page.evaluate(() => JSON.parse(sessionStorage.getItem('alarms1162') || '[]'));

async function boot(page, files = {}) {
    await recordAlarms(page);
    await stubFolderPickerForTest(page);
    await seedLocalLibraryOnceForTest(page);
    await bootAppForTest(page);
    await seedLocalFolderForTest(page);
    for (const [p, t] of Object.entries(files)) await folder(page, 'write', p, t);
    await connectLocalFolderForTest(page);
    await expect.poll(() => page.evaluate(() => window.bookshelf.books.length)).toBe(5);
}

const memoBox = (page) => page.locator('#memo-conflict-dialog');
const syncBox = (page) => page.locator('#sync-conflict-dialog');
const pick = (box, v) => box.getByRole('button', { name: labelOf(v), exact: true }).click();
const shortBox = (page) => page.locator('.note-textarea[data-scope="all"]:visible').first();
const openDetail = async (page) => {
    if (await shortBox(page).count() === 0) await page.getByRole('button', { name: BOOK, exact: true }).first().click();
    await expect(shortBox(page)).toBeVisible();
};
async function writeShortMemo(page, text) {
    await shortBox(page).fill(text);
    await expect.poll(() => shortMemo(page), { timeout: 20_000 }).toBe(text);
}
async function openLongMemo(page, text) {
    await openBookMemoInAppEditor(page, ASIN);
    await waitForBookMemoEditor(page);
    if (text != null) await expect.poll(() => getBookMemoValue(page)).toBe(text);
}
async function saveLongMemo(page, text) {
    await setBookMemoValue(page, text);
    await closeBookMemo(page);
    await expect.poll(() => memoFile(page)).toBe(text); // 送信は閉じた後も続く
}
async function expectInside(page, box) {
    const vw = page.viewportSize();
    for (const el of [box, ...(await box.getByRole('button').all())]) {
        const r = await el.boundingBox();
        expect(r.x).toBeGreaterThanOrEqual(0);
        expect(r.y).toBeGreaterThanOrEqual(0);
        expect(r.x + r.width).toBeLessThanOrEqual(vw.width);
        expect(r.y + r.height).toBeLessThanOrEqual(vw.height);
    }
}

for (const [width, height] of [[390, 844], [1280, 900]]) {
    test.describe(`この端末のフォルダの食い違い・幅${width}`, () => {
        test.use({ viewport: { width, height } });

        // 読書ノートを開いて書き、その間に相手が同じ読書ノートに1行足し、自動の保存 (10秒後) が止まって、選ぶ箱を出した所まで
        async function startMemoConflict(page, by = 'button') {
            await boot(page, { [PATH]: BASE });
            await openLongMemo(page, BASE);
            await folder(page, 'write', PATH, THEIRS);
            await setBookMemoValue(page, MINE);
            await expect(bookMemoStatus(page)).toHaveText(STOPPED, { timeout: 25_000 });
            expect(await alarms(page)).toEqual([]); // 打っている間は箱を自動で出さない
            await (by === 'back' ? pressBookMemoBack(page) : bookMemoActButton(page).click());
        }

        test('読書ノート: 箱が出て相手の行が残る。選ばずに閉じてもう一度押しても、閉じる時も同じ', async ({ page }) => {
            await startMemoConflict(page);
            await expect(memoBox(page)).toBeVisible();
            await expect(memoBox(page).getByRole('button')).toHaveText(DEF.choices.map((c) => c.label));
            await expectInside(page, memoBox(page));
            expect(await memoFile(page)).toBe(THEIRS);
            await page.keyboard.press('Escape');
            await expect(memoBox(page)).toHaveCount(0);
            await expect(bookMemoStatus(page)).toHaveText(STOPPED);
            await bookMemoActButton(page).click();
            await expect(memoBox(page)).toBeVisible();
            await page.keyboard.press('Escape');
            await pressBookMemoBack(page);
            await expect(memoBox(page)).toBeVisible();
            expect(await memoFile(page)).toBe(THEIRS);
            expect(await getBookMemoValue(page)).toBe(MINE);
        });

        test('読書ノート:「保存先の内容を読み込む」で相手の行が本文に出て、続けて保存できる', async ({ page }) => {
            await startMemoConflict(page);
            await pick(memoBox(page), 'remote');
            await expect.poll(() => getBookMemoValue(page)).toBe(THEIRS);
            expect(await memoFile(page)).toBe(THEIRS);
            await saveLongMemo(page, `${THEIRS}\n続き`);
            expect(await alarms(page)).toEqual(['memo-conflict-dialog']);
        });

        test('読書ノート:「この端末の内容で保存先を上書き」でこの端末の本文になって閉じ、続けて保存できる', async ({ page }) => {
            await startMemoConflict(page, 'back');
            await pick(memoBox(page), 'local');
            await expect(page.locator('#book-memo-modal')).not.toHaveClass(/show/);
            await expect.poll(() => memoFile(page)).toBe(MINE);
            await openLongMemo(page, MINE);
            await saveLongMemo(page, `${MINE}\n続き`);
            expect(await alarms(page)).toEqual(['memo-conflict-dialog']);
        });

        test('読書ノート:「この端末の内容を書き出す」で .md が落ち、フォルダも本文も変わらない', async ({ page }) => {
            await startMemoConflict(page);
            const [download] = await Promise.all([page.waitForEvent('download'), pick(memoBox(page), 'export')]);
            expect(download.suggestedFilename()).toBe(FILE);
            expect(bodyOf(readFileSync(await download.path(), 'utf-8'))).toBe(MINE);
            await expect(memoBox(page)).toBeVisible();
            expect(await getBookMemoValue(page)).toBe(MINE);
            expect(await memoFile(page)).toBe(THEIRS);
        });

        // 短文メモを1回保存し、相手が同じ本の短文メモを直し、この端末がまた書いた所まで
        async function startBatchConflict(page) {
            await boot(page);
            await openDetail(page);
            await writeShortMemo(page, 'Aの1回目');
            await page.waitForTimeout(1500); // 1回目の保存の残りのファイルが書き終わるまで
            await theyWriteShortMemo(page, 'Bが直した');
            await shortBox(page).fill('Aの2回目');
            await expect(syncBox(page)).toBeVisible({ timeout: 20_000 });
        }

        test('まとめ保存: 箱が出て相手の短文メモが残り、「上書き」で送れて箱が出直さない', async ({ page }) => {
            await startBatchConflict(page);
            await expectInside(page, syncBox(page));
            expect(await shortMemo(page)).toBe('Bが直した');
            await pick(syncBox(page), 'local');
            await expect.poll(() => shortMemo(page), { timeout: 20_000 }).toBe('Aの2回目');
            await writeShortMemo(page, 'Aの3回目');
            await page.waitForTimeout(1500); // 「箱が出直さない」を見るための間
            expect(await alarms(page)).toEqual(['sync-conflict-dialog']);
        });

        test('まとめ保存:「読み込む」で相手の短文メモが出て、続けて保存できる', async ({ page }) => {
            await startBatchConflict(page);
            await Promise.all([page.waitForEvent('load'), pick(syncBox(page), 'remote')]);
            await expect(page.locator('#loading')).toBeHidden({ timeout: 15_000 });
            await openDetail(page);
            await expect(shortBox(page)).toHaveValue('Bが直した', { timeout: 15_000 });
            await writeShortMemo(page, 'Bの後にAが足した');
            await page.waitForTimeout(1500); // 「箱が出直さない」を見るための間
            expect(await alarms(page)).toEqual(['sync-conflict-dialog']);
        });

        test('まとめ保存: 相手が本棚のファイルを消し、短文メモも変えていた時に「上書き」を選んでも、箱が出続けない', async ({ page }) => {
            const SHELF = 'private/bookshelves/mine.json';
            await boot(page, {
                'private/bookshelves.json': JSON.stringify({ bookshelves: [
                    { internalId: 'fixall001', slug: 'all', name: 'すべて', isSpecial: true },
                    { internalId: 'mine00001', slug: 'mine', name: '相手が消す本棚' }
                ] }),
                [SHELF]: JSON.stringify({ books: [ASIN] })
            });
            await openDetail(page);
            await writeShortMemo(page, 'Aの1回目');
            await page.waitForTimeout(1500); // 1回目の保存の残りのファイルが書き終わるまで
            await theyWriteShortMemo(page, 'Bが直した');
            await folder(page, 'remove', SHELF);
            await shortBox(page).fill('Aの2回目');
            await expect(syncBox(page)).toBeVisible({ timeout: 20_000 });
            expect(await shortMemo(page)).toBe('Bが直した');
            expect(await folder(page, 'read', SHELF)).toBeNull();
            await pick(syncBox(page), 'local');
            await expect.poll(() => shortMemo(page), { timeout: 20_000 }).toBe('Aの2回目');
            await expect.poll(() => folder(page, 'read', SHELF)).toContain(ASIN);
            await page.waitForTimeout(1500); // 「箱が出直さない」を見るための間
            expect(await alarms(page)).toEqual(['sync-conflict-dialog']);
        });

        test('ぶつかっていない保存: 読書ノート・短文メモを続けて保存し、読み込み直してからも保存して、箱も失敗の知らせも出ない', async ({ page }) => {
            await boot(page);
            await openLongMemo(page);
            await saveLongMemo(page, '1回目');
            await openLongMemo(page, '1回目');
            await saveLongMemo(page, '1回目\n2回目');
            await openDetail(page);
            for (const t of ['短文1', '短文2', '短文3']) await writeShortMemo(page, t);
            await page.waitForTimeout(1500);
            await page.reload();
            await expect(page.locator('#loading')).toBeHidden({ timeout: 15_000 });
            await openDetail(page);
            await expect(shortBox(page)).toHaveValue('短文3');
            await writeShortMemo(page, '読み込み直した後');
            await openLongMemo(page, '1回目\n2回目');
            await saveLongMemo(page, '読み込み直した後');
            await page.waitForTimeout(2000);
            expect(await alarms(page)).toEqual([]);
        });
    });
}

test.describe('この端末のフォルダ: ぶつかっていない保存 (幅で変わらない物)', () => {
    test.use({ viewport: { width: 1280, height: 900 } });

    // 短文メモを1回保存した所まで (この端末がフォルダを読み書きした後)
    async function startSaved(page) {
        await boot(page);
        await openDetail(page);
        await writeShortMemo(page, 'Aの1回目');
        await page.waitForTimeout(1500); // 1回目の保存の残りのファイルが書き終わるまで
    }
    const libraryCount = async (page) => { const t = await folder(page, 'read', 'private/library.json'); return t == null ? null : JSON.parse(t).books.length; };
    const MADE = ['private/library.json', 'private/exclusions.json', NOTES, 'private/bookshelves.json', ALL, 'private/settings.json', 'private/main.json'];

    test('使っている間にフォルダの中身が全部消えた: 次の保存で全部のファイルを作り直し、本も書いた字も在る。箱も失敗の知らせも出ない', async ({ page }) => {
        await startSaved(page);
        await page.evaluate(async () => {
            const d = await (await navigator.storage.getDirectory()).getDirectoryHandle('gate-local');
            for (const n of await Array.fromAsync(d.keys())) await d.removeEntry(n, { recursive: true });
        });
        await writeShortMemo(page, 'Aの2回目');
        for (const p of MADE) await expect.poll(() => folder(page, 'read', p), { message: p }).not.toBeNull();
        expect(await libraryCount(page)).toBe(5);
        expect(JSON.parse(await folder(page, 'read', ALL)).books).toHaveLength(5);
        await page.waitForTimeout(1500);
        await expect(page.locator('#app-status-bar [data-sync-failure]')).toHaveCount(0);
        expect(await alarms(page)).toEqual([]);
        await writeShortMemo(page, 'Aの3回目');
        await page.reload();
        await expect(page.locator('#loading')).toBeHidden({ timeout: 15_000 });
        await openDetail(page);
        await expect(shortBox(page)).toHaveValue('Aの3回目');
        expect(await page.evaluate(() => window.bookshelf.books.length)).toBe(5);
    });

    // 「すべての本」のファイルだけが消え、相手が短文メモも変えていた所まで
    async function startAllGone(page) {
        await startSaved(page);
        await theyWriteShortMemo(page, 'Bが直した');
        await folder(page, 'remove', ALL);
        await shortBox(page).fill('Aの2回目');
    }

    test('「すべての本」のファイルだけが消え、相手が短文メモも変えた: 箱が出て、相手の字も本の一覧も残る', async ({ page }) => {
        await startAllGone(page);
        await expect(syncBox(page)).toBeVisible({ timeout: 20_000 });
        expect(await shortMemo(page)).toBe('Bが直した');
        expect(await libraryCount(page)).toBe(5);
        expect(await alarms(page)).toEqual(['sync-conflict-dialog']);
    });

    test('同じ形で「上書き」を選ぶと、この端末の字で全部のファイルがそろい、箱が出直さない', async ({ page }) => {
        await startAllGone(page);
        await expect(syncBox(page)).toBeVisible({ timeout: 20_000 });
        await pick(syncBox(page), 'local');
        await expect.poll(() => shortMemo(page), { timeout: 20_000 }).toBe('Aの2回目');
        await expect.poll(async () => JSON.parse(await folder(page, 'read', ALL) || '{"books":[]}').books.length).toBe(5);
        expect(await libraryCount(page)).toBe(5);
        await writeShortMemo(page, 'Aの3回目');
        await page.waitForTimeout(1500); // 「箱が出直さない」を見るための間
        expect(await alarms(page)).toEqual(['sync-conflict-dialog']);
    });

    test('外で消した読書ノートを、外のアプリで開く設定で押すと、作れる', async ({ page }) => {
        await boot(page, { [PATH]: BASE });
        await openLongMemo(page, BASE);
        await closeBookMemo(page); // 変えていないので何も書かない
        await folder(page, 'remove', PATH);
        await page.evaluate(() => { window.bookshelf.userData.settings.bookMemoOpenWith = 'system'; });
        await openDetail(page);
        await page.locator('#book-detail-pane .memo-file-btn').click();
        await expect.poll(() => folder(page, 'read', PATH)).not.toBeNull();
        expect(await alarms(page)).toEqual([]);
    });

    test('本棚を作って消しても、箱も失敗の知らせも出ない', async ({ page }) => {
        await boot(page);
        const slugs = async () => JSON.parse(await folder(page, 'read', 'private/bookshelves.json')).bookshelves.map((b) => b.slug);
        await pressAddShelf(page);
        await page.locator('#bookshelf-name').fill('作って消す本棚');
        await leaveShelves(page);
        await expect.poll(async () => (await slugs()).length, { timeout: 20_000 }).toBe(2);
        const slug = (await slugs()).find((s) => s !== 'all');
        await expect.poll(() => folder(page, 'read', `private/bookshelves/${slug}.json`)).not.toBeNull();
        const node = page.locator(`#sidebar-bookshelf-tree .tree-node[data-bookshelf-id="${slug}"]`);
        await node.hover();
        await node.locator('.tree-more').click();
        await page.locator('#tree-node-menu [data-act="delete"]').click();
        await page.locator('.cfm-ok:visible').click();
        await expect.poll(() => folder(page, 'read', `private/bookshelves/${slug}.json`), { timeout: 20_000 }).toBeNull();
        await page.waitForTimeout(1500);
        expect(await alarms(page)).toEqual([]);
    });

    test('記事を続けて2回保存しても、箱も失敗の知らせも出ない', async ({ page }) => {
        await boot(page);
        await page.locator('#sidebar-publish').click();
        await page.locator('#art-new').click();
        for (const t of ['記事の題 1回目', '記事の題 2回目']) {
            await fillArtTitle(page, t);
            await flushArtSaveAndRemote(page);
            await expect.poll(() => folder(page, 'read', 'private/publish/articles.json'), { timeout: 20_000 }).toContain(t);
        }
        await page.waitForTimeout(1500);
        expect(await alarms(page)).toEqual([]);
    });

    test('ピン留めメモを続けて2回保存しても、箱も失敗の知らせも出ない', async ({ page }) => {
        await boot(page, { 'private/main.json': JSON.stringify({ home: { widgets: [{ id: 'pinned-memo', span: 6 }] } }) });
        await page.reload(); // ホームの並びと標準のプラグインをフォルダから読む
        const card = page.locator('#dashboard-grid .dashboard-widget[data-widget-id^="pinned-memo"]').first();
        await expect(card.locator('.wp-pm-write, .wp-pm-view').first()).toBeAttached({ timeout: 30_000 });
        for (const t of ['ピン1回目', 'ピン2回目']) {
            await writePinnedMemo(page, card, t);
            await expect.poll(() => folder(page, 'read', PINNED), { timeout: 20_000 }).toContain(t);
        }
        await page.waitForTimeout(1500);
        expect(await alarms(page)).toEqual([]);
    });
});
