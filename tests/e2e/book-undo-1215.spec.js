// 1冊を本棚から外す・除外する・読了日を消す・キーで★を外す、の4つに［元に戻す］が出て、操作の前の姿の全部が戻る (イシュー#1215)。
// 編集中に外しても詳細と打った字が残る事と、ASIN を打ったまま除外した時に確かめの箱が先に出る事も見る。
import { test, expect } from './helpers/test-base.js';
import { addByDetailPicker } from './helpers/shelf-picker.js';
import { readFileSync } from 'node:fs';

const USERDATA = JSON.parse(readFileSync(new URL('../fixtures/fixture-userdata.json', import.meta.url), 'utf-8'));
const LIBRARY = readFileSync(new URL('../fixtures/fixture-library.json', import.meta.url), 'utf-8');
const ASIN = 'B000000002';
const TITLE = 'フィクスチャの本 2';
USERDATA.notes[ASIN] = { memo: '元のひとこと', rating: 5, ratedAt: '2026-05-05T03:00:00.000Z', hasDetailMemo: true };
// 子の本棚にも、並びの真ん中に入れておく
USERDATA.bookshelves.push({ id: 'child', internalId: 'child01', name: '子の本棚', iconName: 'library', description: '', parent: 'fixshelf01', isPublic: false, books: ['B000000003', ASIN, 'B000000001'], notes: {}, createdAt: '2026-06-12T00:00:00.000Z' });
USERDATA.bookOrder.child = ['B000000003', ASIN, 'B000000001'];
const withReadDate = structuredClone(USERDATA);
withReadDate.notes[ASIN].readDate = '2026-05-01';

const pane = (page) => page.locator('#book-detail-pane');
const undo = (page) => page.locator('.toast').getByRole('button', { name: '元に戻す' });
const ok = (page) => page.locator('.cfm-ok').last();

async function boot(page, userData = USERDATA) {
    await page.addInitScript(([u, l]) => {
        if (sessionStorage.getItem('seeded')) return;
        sessionStorage.setItem('seeded', '1');
        localStorage.setItem('virtualBookshelf_userData', u);
        localStorage.setItem('virtualBookshelf_library', l);
        localStorage.setItem('bookshelf_sync', JSON.stringify({ method: 'local' }));
    }, [JSON.stringify(userData), LIBRARY]);
    await page.goto('index.html');
    await page.waitForFunction(() => window.bookshelf && window.bookshelf.userData && (window.bookshelf.books || []).length > 0);
    await page.evaluate(() => window.bookshelf.switchBookshelf('all'));
    await page.locator(`#bookshelf .book-item[data-asin="${ASIN}"]`).first().click();
    await expect(pane(page).locator('.bd-title')).toBeVisible();
}
const edit = (page) => page.locator('#app-detail .edit-mode-btn').click();
// 操作で変わり得る物の全部: 本の記録・本棚ごとの本と並び・除外・蔵書の順
const shape = (page) => page.evaluate((asin) => {
    const { userData: u, bookManager } = window.bookshelf;
    return {
        note: u.notes[asin],
        shelves: u.bookshelves.map((s) => [s.id, [...s.books]]),
        order: Object.fromEntries(Object.entries(u.bookOrder).map(([k, v]) => [k, [...v]])),
        exclusions: [...((u._storage || {}).exclusions || [])],
        library: bookManager.library.books.map((b) => b.asin),
    };
}, ASIN);

const OPS = {
    外す: async (page) => { await edit(page); await pane(page).locator('.remove-from-bookshelf').first().click(); await ok(page).click(); },
    除外: async (page) => { await edit(page); await pane(page).locator('.exclude-btn').click(); await ok(page).click(); },
    読了日を消す: async (page) => {
        await pane(page).locator('.bd-readdate-edit').click();
        await pane(page).locator('.bd-readdate-clear').click();
    },
    'キーで★を外す': async (page) => {
        await pane(page).locator('.star-rating').focus();
        for (let i = 0; i < 5; i += 1) await page.keyboard.press('ArrowLeft');
    },
};

for (const [width, height] of [[390, 844], [1280, 800]]) {
    test.describe(`幅${width}`, () => {
        test.use({ viewport: { width, height }, hasTouch: width === 390 });

        for (const [name, run] of Object.entries(OPS)) {
            test(`${name}: ［元に戻す］で前の姿の全部が戻る`, async ({ page }) => {
                await boot(page, name === '読了日を消す' ? withReadDate : USERDATA);
                const before = await shape(page);
                await run(page);
                await expect.poll(async () => JSON.stringify(await shape(page))).not.toBe(JSON.stringify(before));
                await expect(undo(page)).toBeVisible();
                await undo(page).click();
                await expect.poll(() => shape(page)).toEqual(before);
                // 読み直した後も同じ (端末の中の控えに書けている)
                await page.reload();
                await page.waitForFunction(() => window.bookshelf && window.bookshelf.userData && (window.bookshelf.books || []).length > 0);
                expect(await shape(page)).toEqual(before);
            });
        }

        test('［元に戻す］のすぐ後に付けた★と、同じ本棚へ足した本が残る', async ({ page }) => {
            await boot(page);
            const before = await shape(page);
            await OPS.外す(page);
            await undo(page).click();
            await pane(page).locator('.star-rating .star[data-rating="2"]').click();
            await page.evaluate(() => { const b = window.bookshelf; b.showBookDetail(b.books.find((x) => x.asin === 'B000000004')); });
            await edit(page);
            await addByDetailPicker(page, 'fixshelf');
            const now = await shape(page);
            const books = (s, id) => s.shelves.find(([k]) => k === id)[1];
            expect(books(now, 'fixshelf')).toContain('B000000004');
            expect(books(now, 'fixshelf').filter((a) => a !== 'B000000004')).toEqual(books(before, 'fixshelf'));
            expect(books(now, 'child')).toEqual(books(before, 'child'));
            expect(now.note).toMatchObject({ memo: '元のひとこと', hasDetailMemo: true, rating: 2 });
        });

        test('★: 続けて下げている間に、ほかの道で★が変わると、続きが切れて、変わった後の★へ戻る', async ({ page }) => {
            await boot(page);
            const star = pane(page).locator('.star-rating');
            await star.focus();
            await page.keyboard.press('ArrowLeft'); // 5→4
            // 別の端末の★3 が届いた形 (画面のフォーカスは動かない)
            await page.evaluate((a) => { const b = window.bookshelf; b.userData.notes[a] = { ...b.userData.notes[a], rating: 3 }; b._applyRatingEverywhere(a, 3); }, ASIN);
            await expect(star).toBeFocused();
            await expect(star).toHaveAttribute('aria-valuenow', '3');
            for (let i = 0; i < 3; i += 1) await page.keyboard.press('ArrowLeft');
            await undo(page).click();
            await expect.poll(async () => (await shape(page)).note).toMatchObject({ rating: 3, memo: '元のひとこと' });
            await expect(star).toHaveAttribute('aria-valuenow', '3');
        });

        test('本棚の一覧から開いた本を除外すると、その本棚に残る', async ({ page }) => {
            await boot(page);
            await page.evaluate(() => { location.hash = '#/bookshelf/fixshelf'; });
            await expect(page.locator('#bookshelf .book-item')).toHaveCount(3);
            await page.locator(`#bookshelf .book-item[data-asin="${ASIN}"]`).first().click();
            await OPS.除外(page);
            await expect(undo(page)).toBeVisible();
            await expect(page.locator('#bookshelf .book-item')).toHaveCount(2);
            await expect(page.locator('#bookshelf .book-item').first()).toBeVisible();
            await undo(page).click();
            await expect(page.locator('#bookshelf .book-item')).toHaveCount(3);
        });

        test('編集中に外しても、詳細と打った字が残る', async ({ page }) => {
            await boot(page);
            await edit(page);
            await pane(page).locator('.edit-original-asin').fill('B0NEW12345');
            await pane(page).locator('.remove-from-bookshelf').first().click();
            await ok(page).click();
            await expect.poll(async () => (await shape(page)).shelves.find(([id]) => id === 'fixshelf')[1]).not.toContain(ASIN);
            await expect(page.locator('.toast').filter({ hasText: TITLE })).toBeVisible();
            await expect(page.locator('.cfm-overlay')).toHaveCount(0);
            await expect(pane(page).locator('.edit-original-asin')).toHaveValue('B0NEW12345');
            await expect(pane(page).locator('.bd-shelf-add')).toBeFocused();
            // 戻した後も、打った字は残る
            await undo(page).click();
            await expect.poll(async () => (await shape(page)).shelves.find(([id]) => id === 'child')[1]).toEqual(['B000000003', ASIN, 'B000000001']);
            await expect(pane(page).locator('.bd-tree-row[data-bookshelf-id="fixshelf"] .remove-from-bookshelf')).toBeVisible();
            await expect(pane(page).locator('.edit-original-asin')).toHaveValue('B0NEW12345');
        });

        test('外す箱の字と、［外す］の大きさ', async ({ page }) => {
            await boot(page);
            await edit(page);
            const size = await pane(page).locator('.remove-from-bookshelf').first().evaluate((b) => { const r = b.getBoundingClientRect(); return [r.width, r.height, b.textContent]; });
            expect(size).toEqual([54, 36, '外す']);
            await pane(page).locator('.remove-from-bookshelf').first().click();
            const box = page.locator('.cfm-overlay').last();
            for (const t of ['本棚から外す', `「${TITLE}」を「テスト本棚」から外しますか？`, '本自体は削除されません。', '子の本棚からもまとめて外れます:']) await expect(box).toContainText(t);
            await expect(ok(page)).toHaveText('外す');
        });

        test('ASIN を打ったまま除外すると、先に ASIN の確かめの箱が出る', async ({ page }) => {
            await boot(page);
            await edit(page);
            await pane(page).locator('.edit-original-asin').fill('B0NEW12345');
            await pane(page).locator('.exclude-btn').click();
            await expect(page.locator('.cfm-overlay').last()).toContainText('ASIN の変更を保存しますか？');
            expect((await shape(page)).exclusions).toEqual([]);
            // Esc = 打った字を残して編集へ戻る
            await page.keyboard.press('Escape');
            await expect(page.locator('.cfm-overlay')).toHaveCount(0);
            await expect(pane(page).locator('.edit-original-asin')).toHaveValue('B0NEW12345');
            // 保存しない = 元の番号のまま除外の箱へ
            await pane(page).locator('.exclude-btn').click();
            await page.locator('.cfm-overlay .cfm-cancel').click();
            await expect(page.locator('.cfm-overlay').last()).toContainText('「除外した本」の画面で元に戻せます。');
            await ok(page).click();
            await expect.poll(async () => (await shape(page)).exclusions).toEqual([ASIN]);
            await undo(page).click();
            await expect.poll(async () => (await shape(page)).exclusions).toEqual([]);
        });

        test('ASIN を打ったまま除外して「保存」を選ぶと、替えた番号で除外し、戻すと替えた番号で戻る。直せない番号なら止まる', async ({ page }) => {
            await boot(page);
            const before = JSON.parse(JSON.stringify(await shape(page)).replaceAll(ASIN, 'B0NEW12345'));
            await edit(page);
            await pane(page).locator('.edit-original-asin').fill('B000000003'); // もう在る番号
            await pane(page).locator('.exclude-btn').click();
            await ok(page).click();
            await expect(pane(page).locator('#bd-info-edit-original-asin-reason')).toBeVisible();
            await expect(page.locator('.cfm-overlay')).toHaveCount(0);
            await expect(pane(page).locator('.edit-original-asin')).toHaveValue('B000000003');
            await pane(page).locator('.edit-original-asin').fill('B0NEW12345');
            await pane(page).locator('.exclude-btn').click();
            await ok(page).click();
            await expect(page.locator('.cfm-overlay').last()).toContainText('『すべての本』から除外しますか？');
            await ok(page).click();
            await expect.poll(async () => (await shape(page)).exclusions).toEqual(['B0NEW12345']);
            await undo(page).click();
            await expect.poll(async () => { const { note, ...rest } = await shape(page); return rest; }).toEqual((({ note, ...rest }) => rest)(before));
            expect(await page.evaluate(() => window.bookshelf.userData.notes.B0NEW12345.memo)).toBe('元のひとこと');
        });

        test('★: 上げると続きが切れ、手で入れた読了日が在る時は知らせない。戻せない時は字で伝える', async ({ page }) => {
            await boot(page);
            const star = pane(page).locator('.star-rating');
            const note = () => page.evaluate((a) => window.bookshelf.userData.notes[a], ASIN);
            await star.focus();
            for (const k of ['ArrowLeft', 'ArrowLeft', 'ArrowRight']) await page.keyboard.press(k); // 5→3→4
            await expect(undo(page)).toHaveCount(0);
            for (let i = 0; i < 4; i += 1) await page.keyboard.press('ArrowLeft');
            await undo(page).click();
            await expect.poll(note).toMatchObject({ rating: 4, ratedAt: '2026-05-05T03:00:00.000Z', memo: '元のひとこと', hasDetailMemo: true });
            await expect(star).toHaveAttribute('aria-valuenow', '4');
            // フォーカスが離れると切れる
            await star.focus();
            await page.keyboard.press('ArrowLeft');
            await pane(page).locator('.bd-readdate-edit').focus();
            await star.focus();
            await page.keyboard.press('Home');
            await undo(page).click();
            await expect.poll(note).toMatchObject({ rating: 3, ratedAt: '2026-05-05T03:00:00.000Z' });
            // 知らせの後に★を付け直した: その★が残る
            await star.focus();
            await page.keyboard.press('Home');
            await expect(undo(page)).toBeVisible();
            await page.keyboard.press('ArrowRight');
            await undo(page).click();
            await expect(page.locator('.toast')).toContainText(['別の変更が入っているため、元に戻せませんでした。']);
            expect((await note()).rating).toBe(1);
            // 手で入れた読了日が在る
            await page.evaluate((a) => window.bookshelf.saveReadDate(a, '2026-05-01'), ASIN);
            await star.focus();
            await page.keyboard.press('Home');
            await expect.poll(async () => (await note()).rating).toBe(0);
            await expect(undo(page)).toHaveCount(0);
        });

        test('読了日: 「なし」「不明」と★を付けた日に替わる時に出て、日付の直しと印だけを消した時は出ない', async ({ page }) => {
            await boot(page, withReadDate);
            const day = (v) => expect(pane(page).locator('.bd-readdate-v')).toHaveText(v);
            const open = () => pane(page).locator('.bd-readdate-edit').click();
            const pick = async (v) => { await open(); await pane(page).locator(`.bd-readdate-radio[value="${v}"]`).check(); await pane(page).locator('.bd-readdate-save').click(); };
            for (const [v, label] of [['none', 'なし'], ['unknown', '不明']]) {
                await pick(v);
                await day(label);
                await expect(page.locator('.toast').filter({ hasText: '読了日（2026年5月1日）を外しました。' })).toHaveCount(1);
                await undo(page).click();
                await day('2026年5月1日');
            }
            await open();
            await pane(page).locator('.bd-readdate-clear').click();
            await day('2026年5月5日'); // ★を付けた日
            await expect(undo(page)).toBeVisible();
            // 直している途中の日付は、［元に戻す］で消えない
            await open();
            await pane(page).locator('.bd-readdate-input').fill('2026-04-04');
            await undo(page).click();
            await expect(pane(page).locator('.bd-readdate-input')).toHaveValue('2026-04-04');
            await pane(page).locator('.bd-readdate-save').click();
            await day('2026年4月4日');
            await expect(undo(page)).toHaveCount(0);
            await pick('unknown');
            await undo(page).click();
            await day('2026年4月4日');
            await pick('none');
            await day('なし');
            await page.locator('.toast').evaluateAll((els) => els.forEach((el) => el.remove())); // 6秒で消えるのを待つ代わり
            await open();
            await pane(page).locator('.bd-readdate-clear').click(); // 印だけを消す
            await day('2026年5月5日');
            await expect(undo(page)).toHaveCount(0);
        });

        test('プラグインへの知らせと、知らせは1つだけ・子の本棚を開いていても一覧が替わる', async ({ page }) => {
            await boot(page);
            await page.evaluate(() => {
                window.__ev = [];
                const api = window.bookshelf.pluginAPI; const emit = api._emit.bind(api);
                api._emit = (n, d) => { if (/^(book|note):/.test(n)) window.__ev.push([n, d.reason || '', d.asin || d.book?.asin]); return emit(n, d); };
                window.bookshelf.switchBookshelf('child');
            });
            const cards = page.locator(`#bookshelf .book-item[data-asin="${ASIN}"]`);
            await expect(page.locator('#bookshelf .book-item')).toHaveCount(3);
            await page.evaluate((a) => { window.bookshelf.showBookDetail(window.bookshelf.books.find((b) => b.asin === a), true); }, ASIN);
            await pane(page).locator('.bd-tree-row[data-bookshelf-id="fixshelf"] .remove-from-bookshelf').click();
            await ok(page).click();
            await expect(cards).toHaveCount(0);
            await undo(page).click();
            await expect(cards).toHaveCount(1);
            await pane(page).locator('.bd-tree-row[data-bookshelf-id="fixshelf"] .remove-from-bookshelf').click();
            await ok(page).click();
            await expect(undo(page)).toBeVisible();
            await pane(page).locator('.exclude-btn').click();
            await ok(page).click();
            await expect(page.locator('.toast').filter({ hasText: 'を除外しました。' })).toBeVisible();
            await expect(undo(page)).toHaveCount(1);
            await undo(page).click();
            await expect.poll(() => page.evaluate(() => window.__ev)).toEqual([['book:removed', 'excluded', ASIN], ['book:added', 'unexcluded', ASIN]]);
        });

        test('別のタブで保存先が替わったページ: 外す・除外は箱が出ず、★・読了日は［元に戻す］が出ず、出ていた［元に戻す］も書かない', async ({ page }) => {
            await boot(page, withReadDate);
            await edit(page);
            await pane(page).locator('.remove-from-bookshelf').first().click();
            await ok(page).click();
            await expect(undo(page)).toBeVisible();
            const before = await shape(page);
            await page.evaluate(() => localStorage.setItem('bookshelf_sync', JSON.stringify({ method: 'github', methodChosen: true, github: { owner: 'o', repo: 'r', branch: 'main', basePath: '', token: 't', login: 'o' } })));
            await undo(page).click();
            const stopped = page.locator('.toast').filter({ hasText: '保存を止めています' });
            await expect(stopped).toBeVisible();
            await stopped.locator('.toast-close').click(); // 閉じるまで残る知らせ。iPhone 相当では詳細の一番下のボタンに重なる
            await pane(page).locator('.exclude-btn').click();
            await page.waitForTimeout(300);
            await expect(page.locator('.cfm-overlay')).toHaveCount(0);
            expect(await shape(page)).toEqual(before);
            await pane(page).locator('.bd-readdate-edit').click();
            await pane(page).locator('.bd-readdate-clear').click();
            await pane(page).locator('.star-rating').focus();
            await page.keyboard.press('Home');
            await expect(pane(page).locator('.bd-readdate-v')).toHaveText('不明');
            await expect(undo(page)).toHaveCount(0);
        });
    });
}
