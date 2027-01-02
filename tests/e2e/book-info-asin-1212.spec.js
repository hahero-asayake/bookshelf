// イシュー#1212: 本の情報の編集の ASIN の2つの欄は、［変更］か Enter の時だけ保存する。
//   【保存】押すまで何も書かない。直せない番号は欄の下に理由を出して替えない
//   【付いて来る物】★・ひとこと・読書ノート・本棚・読了日。詳細は閉じず、新しい番号の本を編集の形のまま開いている (3つの保存先)
//   【読書ノート】送っている途中は届くのを待つ。届かなければ替えない (書きかけは番号で端末に残るため)
//   【押さずに離れる】どの離れ方でも、離れた後に「ASIN の変更を保存しますか？」を出す。Esc・枠の外は、打った字を残して編集へ戻る
import { test, expect } from './helpers/test-base.js';
import { readFileSync } from 'node:fs';
import { openCommandPalette } from './helpers/nav.js';
import { setBookMemoValue, closeBookMemo } from './helpers/book-memo.js';
import { STORES, ASIN as MEMO_ASIN, TITLE, PATH, OLD, openDetail, openMemo, holdNewTitleWrite } from './helpers/book-memo-rename.js';

const USERDATA = JSON.parse(readFileSync(new URL('../fixtures/fixture-userdata.json', import.meta.url), 'utf-8'));
const LIBRARY = readFileSync(new URL('../fixtures/fixture-library.json', import.meta.url), 'utf-8');
const ASIN = 'B000000002'; const OTHER = 'B000000003'; const NEW = 'B0NEW12345'; const THIRD = 'B0THIRD123';
const SHELF = 'fixshelf';
USERDATA.notes[ASIN] = { memo: '元のひとこと', rating: 4, readDate: '2023-05-05' };
const SHORT = 'ASIN は10桁の英数字です。';
const ASK = 'ASIN の変更を保存しますか？';
const SLOW = { timeout: 20_000 };

const pane = (p) => p.locator('#book-detail-pane');
const input = (p, key = 'asin') => pane(p).locator(key === 'asin' ? '.edit-original-asin' : '.edit-updated-asin');
const change = (p, key = 'asin') => pane(p).locator(`[data-info-field="${key}"]`).getByRole('button', { name: '変更' });
const reason = (p, key = 'asin') => pane(p).locator(`[data-info-field="${key}"] [role="alert"]`);
const state = (p, key = 'asin') => pane(p).locator(`[data-info-field="${key}"] .bd-info-state`);
const ask = (p) => p.locator('.cfm-overlay', { hasText: ASK });
const editing = (p) => expect(pane(p).locator('.bd.editing')).toBeVisible();
const ready = (p) => p.waitForFunction(() => window.bookshelf && window.bookshelf.userData && (window.bookshelf.books || []).length > 0);
const hash = (p) => p.evaluate(() => location.hash.slice(1));
/** 端末に残っている物のうち、番号で持つ物 */
const stored = (p) => p.evaluate((shelf) => {
    const lib = JSON.parse(localStorage.getItem('virtualBookshelf_library')); const u = JSON.parse(localStorage.getItem('virtualBookshelf_userData'));
    return { books: lib.books.map((b) => b.asin), updated: lib.books.filter((b) => b.updatedAsin).map((b) => [b.asin, b.updatedAsin]), notes: u.notes, shelf: u.bookshelves.find((b) => b.id === shelf).books };
}, SHELF);

async function openEdit(page) {
    await page.addInitScript(([u, l]) => {
        if (sessionStorage.getItem('seeded')) return;
        sessionStorage.setItem('seeded', '1');
        localStorage.setItem('virtualBookshelf_userData', u); localStorage.setItem('virtualBookshelf_library', l);
        localStorage.setItem('bookshelf_sync', JSON.stringify({ method: 'local' }));
    }, [JSON.stringify(USERDATA), LIBRARY]);
    await page.goto('index.html');
    await ready(page);
    await page.evaluate(() => window.bookshelf.switchBookshelf('all'));
    await page.locator(`#bookshelf .book-item[data-asin="${ASIN}"]`).first().click();
    await page.locator('#app-detail .edit-mode-btn').click();
    await editing(page);
}
/** 番号が替わり、付いて来る物も全部そろっている */
async function expectMoved(page, before, to = NEW) {
    const now = await stored(page);
    expect(now.books).toEqual(before.books.map((a) => (a === ASIN ? to : a)));
    expect(now.shelf).toEqual(before.shelf.map((a) => (a === ASIN ? to : a)));
    expect(now.notes[to]).toMatchObject({ memo: '元のひとこと', rating: 4, readDate: '2023-05-05' });
    expect(now.notes[ASIN]).toBeUndefined();
}

const closed = (p) => expect(p.locator('body')).not.toHaveClass(/book-detail-pinned/);
/** 詳細を開いたまま、別の本へ移る */
const openBook = async (p, w, asin) => {
    if (w === 1280) return p.locator(`#bookshelf .book-item[data-asin="${asin}"]`).first().click({ delay: 150 });
    const title = `フィクスチャの本 ${Number(asin.slice(1))}`;
    await openCommandPalette(p);
    await p.fill('#command-palette input', title);
    await expect(p.locator('#command-palette')).toContainText(title);
    return p.keyboard.press('Enter');
};
const openOther = (p, w) => openBook(p, w, OTHER);
const onOther = (p) => expect(pane(p).locator('.bd-title')).toHaveText('フィクスチャの本 3');
const WAYS = {
    '←': { at: [390], go: (p) => p.locator('#mobile-detail-back').click(), after: closed },
    '×': { at: [1280], go: (p) => p.locator('#book-detail-pc-close').click(), after: closed },
    Esc: { at: [1280], go: (p) => p.keyboard.press('Escape'), after: closed }, // 幅390では Esc で詳細を閉じない
    別の本: { at: [390, 1280], go: openOther, after: onOther },
    戻る: { at: [390, 1280], go: (p) => p.goBack(), after: closed },
    左の列からホーム: { at: [1280], go: (p) => p.locator('#app-sidebar .sidebar-brand').click(), after: closed },
    編集を終える: { at: [390, 1280], go: (p) => p.locator('#app-detail .cancel-edit-btn').click(), after: (p) => expect(p.locator('#app-detail .edit-mode-btn')).toBeVisible() },
};

for (const [w, h] of [[390, 844], [1280, 800]]) test.describe(`ASIN の欄・幅${w}`, () => {
    test.use({ viewport: { width: w, height: h } });

    test('【保存】［変更］を押すまで書かない。押すと、付いて来る物ごと新しい番号の本になり、編集の形のまま開いている', async ({ page }) => {
        await openEdit(page);
        const before = await stored(page);
        await input(page).fill(NEW);
        await pane(page).locator('.edit-title').click(); // 欄を離れても保存しない
        await input(page, 'updatedAsin').click();
        expect(await stored(page)).toEqual(before);
        await change(page).click();
        await expect(state(page)).toHaveText('保存済み');
        await editing(page);
        await expect(input(page)).toHaveValue(NEW);
        await expect(pane(page).locator('.note-textarea')).toHaveValue('元のひとこと');
        await expect(pane(page).locator('.star-rating')).toHaveAttribute('data-current-rating', '4');
        expect(await hash(page)).toContain(`book/${NEW}`);
        await expectMoved(page, before);
        await expect(page.locator('.toast')).toHaveCount(0);
        await page.goBack(); // 番号を替えても、戻る先は本棚のまま
        await closed(page);
        await expect(ask(page)).toHaveCount(0);
        await page.reload();
        await ready(page);
        await expectMoved(page, before);
    });

    test('【直せない番号】欄の下に理由を出し、替えない。打ち直すと消える。Enter でも替える', async ({ page }) => {
        await openEdit(page);
        const before = await stored(page);
        for (const [typed, text] of [['B0ABC', SHORT], ['', SHORT], ['9791032700006', '979 で始まる番号は登録できません。10桁の番号を入力してください。'], [OTHER, 'この ASIN はほかの本が使っています。']]) {
            await input(page).fill(typed);
            await expect(reason(page)).toBeHidden();
            await change(page).click();
            await expect(reason(page)).toHaveText(text);
            await expect(input(page)).toHaveValue(typed);
            await expect(input(page)).toHaveAttribute('aria-invalid', 'true');
        }
        expect(await stored(page)).toEqual(before);
        await expect(page.locator('.toast')).toHaveCount(0);
        await input(page).fill('978-4-10-101003-8');
        await page.keyboard.press('Enter');
        await expect(input(page)).toHaveValue('410101003X');
        await expect(input(page), '押した欄にフォーカスが残る').toBeFocused();
        await expectMoved(page, before, '410101003X');
    });

    test('【2つ目の欄】その欄だけを保存する。もう1つの欄に打った字は残る。空にすると差し替えをやめる', async ({ page }) => {
        await openEdit(page);
        await input(page).fill(NEW);
        await input(page, 'updatedAsin').fill(THIRD);
        await change(page, 'updatedAsin').click();
        await expect(state(page, 'updatedAsin')).toHaveText('保存済み');
        expect((await stored(page)).updated).toEqual([[ASIN, THIRD]]);
        await expect(input(page)).toHaveValue(NEW);
        await expect(pane(page).locator('.amazon-link').first()).toHaveAttribute('href', new RegExp(THIRD));
        await input(page, 'updatedAsin').fill('');
        await change(page, 'updatedAsin').click();
        await expect.poll(async () => (await stored(page)).updated).toEqual([]);
        await expect(ask(page)).toHaveCount(0);
    });

    for (const [way, { at, go, after }] of Object.entries(WAYS).filter(([, x]) => x.at.includes(w))) {
        test(`【押さずに離れる】${way}: 離れた後に確かめる。［保存］で替わる`, async ({ page }) => {
            await openEdit(page);
            const before = await stored(page);
            await input(page).fill(NEW);
            await go(page, w);
            await expect(ask(page)).toBeVisible();
            await after(page);
            expect(await stored(page)).toEqual(before);
            await ask(page).getByRole('button', { name: '保存', exact: true }).click();
            await expect.poll(async () => (await stored(page)).books).toContain(NEW);
            await expectMoved(page, before);
            await after(page); // 離れた先のまま
            await expect(ask(page)).toHaveCount(0);
        });
        test(`【押さずに離れる】${way}: Esc で、打った字を残して編集へ戻る。［保存しない］で元のまま`, async ({ page }) => {
            await openEdit(page);
            const before = await stored(page);
            await input(page).fill(NEW);
            await go(page, w);
            await expect(ask(page)).toBeVisible();
            await page.keyboard.press('Escape');
            await expect(ask(page)).toHaveCount(0);
            await editing(page);
            await expect(input(page)).toHaveValue(NEW);
            await expect(input(page)).toBeFocused();
            expect(await hash(page)).toContain(`book/${ASIN}`);
            await go(page, w);
            await ask(page).getByRole('button', { name: '保存しない' }).click();
            await after(page);
            await page.waitForTimeout(300);
            await expect(ask(page)).toHaveCount(0);
            expect(await stored(page)).toEqual(before);
        });
    }

    test('【押さずに離れる】「←」と × の着地が遅れても、着地した後に確かめる', async ({ page }) => {
        await page.addInitScript(() => { const back = history.back.bind(history); history.back = () => { setTimeout(back, 300); }; });
        await openEdit(page);
        const before = await stored(page);
        await input(page).fill(NEW);
        await page.locator(w === 390 ? '#mobile-detail-back' : '#book-detail-pc-close').click();
        await closed(page);
        await expect(ask(page)).toBeVisible();
        await page.waitForTimeout(500);
        await expect(ask(page)).toBeVisible(); // 後から閉じられない
        await closed(page);
        await ask(page).getByRole('button', { name: '保存しない' }).click();
        await expect(ask(page)).toHaveCount(0);
        expect(await stored(page)).toEqual(before);
    });

    test('【押さずに離れる】枠の外でも編集へ戻る。［保存］で直せない番号は、理由を出して編集へ戻る', async ({ page }) => {
        await openEdit(page);
        const before = await stored(page);
        await input(page).fill('B0ABC');
        await page.goBack();
        await ask(page).click({ position: { x: 5, y: 5 } });
        await editing(page);
        await expect(input(page)).toHaveValue('B0ABC');
        await page.goBack();
        await ask(page).getByRole('button', { name: '保存', exact: true }).click();
        await editing(page);
        await expect(reason(page)).toHaveText(SHORT);
        await expect(input(page)).toHaveValue('B0ABC');
        expect(await stored(page)).toEqual(before);
    });

    test('【読み直し】打った番号が在る時だけ、ブラウザの確かめが出る。やめると字が残り、進むと元の番号のまま', async ({ page }) => {
        await openEdit(page);
        const before = await stored(page);
        const seen = []; let accept = true;
        page.on('dialog', (d) => { seen.push(d.type()); return accept ? d.accept() : d.dismiss(); });
        await input(page).click();
        await page.reload();
        await ready(page);
        expect(seen, '打っていない時は出ない').toEqual([]);
        await page.locator('#app-detail .edit-mode-btn').click();
        await input(page).click();
        await page.keyboard.press('End');
        await page.keyboard.type('9');
        accept = false;
        await page.evaluate(() => { setTimeout(() => location.reload(), 0); });
        await expect.poll(() => seen).toEqual(['beforeunload']);
        await expect(input(page)).toHaveValue(`${ASIN}9`);
        accept = true;
        await page.reload();
        await ready(page);
        expect(seen).toEqual(['beforeunload', 'beforeunload']);
        expect(await stored(page)).toEqual(before);
    });

    test('【戻る】前の番号の履歴へ戻ると、新しい番号の本が開く', async ({ page }) => {
        await openEdit(page);
        await openOther(page, w);
        await onOther(page);
        await openBook(page, w, ASIN);
        await expect(pane(page).locator('.bd-title')).toHaveText('フィクスチャの本 2');
        await page.locator('#app-detail .edit-mode-btn').click();
        await input(page).fill(NEW);
        await change(page).click();
        await expect(input(page)).toHaveValue(NEW);
        await page.goBack();
        await onOther(page);
        await page.goBack();
        await expect(pane(page).locator('.bd-title')).toHaveText('フィクスチャの本 2');
        await expect.poll(() => hash(page)).toContain(`book/${NEW}`);
        await expect(pane(page).locator('.bd-meta')).toContainText(NEW);
    });
});

test('幅390で Esc を押しても詳細は閉じず、打った番号は残る', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await openEdit(page);
    await input(page).fill(NEW);
    await page.keyboard.press('Escape');
    await editing(page);
    await expect(input(page)).toHaveValue(NEW);
    await expect(ask(page)).toHaveCount(0);
});

// ===== 3つの保存先 =====
const memoPath = (asin) => PATH.replace(MEMO_ASIN, asin);
const json = async (read, path) => JSON.parse(await read(path) || '{}');
const savedBooks = async (read) => ((await json(read, 'private/library.json')).books || []).map((b) => b.asin);
const editMode = async (page) => { await openDetail(page); await page.locator('#app-detail .edit-mode-btn').click(); await editing(page); };

for (const store of Object.keys(STORES)) test.describe(`ASIN を替える・${store}`, () => {
    test.skip(({ browserName }) => store === '端末のフォルダ' && browserName !== 'chromium', 'この端末のフォルダは Chrome/Edge だけ');
    test.use({ viewport: { width: 1280, height: 800 } });

    test('★・ひとこと・読書ノート・本棚・読了日が付いて来て、保存先にも前の番号が残らない', async ({ page }) => {
        const read = await STORES[store](page);
        const shelfFile = 'private/bookshelves/tameshi.json';
        await page.evaluate(async (a) => {
            const app = window.bookshelf;
            const bs = app.bookshelfManager.create({ name: '試しの本棚', slug: 'tameshi' });
            app.bookshelfManager.addBookToBookshelf(bs.internalId, a);
            app.userData.notes[a] = { ...app.userData.notes[a], readDate: '2023-05-05' };
            await app.saveUserData();
        }, MEMO_ASIN);
        await editMode(page);
        await pane(page).locator('.star-rating .star[data-rating="3"]').first().click();
        await pane(page).locator('.note-textarea').fill('続けて書いたひとこと'); // 保存の予約 (0.3秒) が残っている間に番号を替える
        await input(page).fill(NEW);
        await change(page).click();
        await expect(input(page)).toHaveValue(NEW);
        await editing(page);
        await expect(pane(page).locator('.note-textarea')).toHaveValue('続けて書いたひとこと');
        await expect(pane(page).locator('[data-note-body]')).toContainText(OLD);
        await expect(state(page)).toHaveText('保存済み', SLOW);
        expect(await savedBooks(read)).toContain(NEW);
        expect(await savedBooks(read)).not.toContain(MEMO_ASIN);
        const notes = (await json(read, 'private/notes.json')).notes;
        expect(notes[NEW]).toMatchObject({ rating: 3, memo: '続けて書いたひとこと', readDate: '2023-05-05', hasDetailMemo: true });
        expect(notes[MEMO_ASIN]).toBeUndefined();
        await expect.poll(() => read(memoPath(NEW)), SLOW).toContain(OLD);
        await expect.poll(() => read(PATH), SLOW).toBeNull();
        expect(await read(shelfFile)).toContain(NEW);
        expect(await read(shelfFile)).not.toContain(MEMO_ASIN);
        await page.reload();
        await ready(page);
        await expect(pane(page).locator('[data-note-body]')).toContainText(OLD, SLOW);
        await expect(pane(page).locator('.bd-title')).toHaveText(TITLE);
    });

    for (const how of ['ok', 'fail']) test(`読書ノートを送っている途中に［変更］: ${how === 'ok' ? '届いてから替わり、新しい字が付いて来る' : '届かなければ替えず、理由を出す'}`, async ({ page }) => {
        const read = await STORES[store](page);
        const hold = await holdNewTitleWrite(page, store, PATH);
        await openMemo(page);
        await setBookMemoValue(page, '送っている途中の字');
        await closeBookMemo(page);
        await expect.poll(() => hold.held()).toBe(true);
        await editMode(page);
        await input(page).fill(NEW);
        await change(page).click();
        await expect(state(page)).toHaveText('保存中');
        await page.waitForTimeout(300);
        expect(await page.evaluate((a) => window.bookshelf.books.some((b) => b.asin === a), MEMO_ASIN), '届くまでは替えない').toBe(true);
        await hold.end(how);
        if (how === 'ok') {
            await expect(input(page)).toHaveAttribute('data-asin', NEW, SLOW);
            await expect(pane(page).locator('[data-note-body]')).toContainText('送っている途中の字');
            await expect.poll(() => read(memoPath(NEW)), SLOW).toContain('送っている途中の字');
            await expect.poll(() => read(PATH), SLOW).toBeNull();
        } else {
            await expect(reason(page)).toHaveText('読書ノートをまだ保存できていないため、変更できません。', SLOW);
            await expect(input(page)).toHaveValue(NEW);
            await expect(input(page)).toHaveAttribute('data-asin', MEMO_ASIN);
            await expect(pane(page).locator('[data-note-body]'), '書いた字は残る').toContainText('送っている途中の字');
            expect(await savedBooks(read)).toContain(MEMO_ASIN);
        }
    });
});
