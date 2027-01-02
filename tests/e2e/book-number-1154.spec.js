// イシュー#1154: 手で足す本の番号。13桁の番号が頭の10桁に切れて、別の本として登録されていた (設計書24 の N-4)。
// 利用者の操作で番号を入れ、登録された番号を端末の控え (localStorage) で読む。登録できない番号は、本が増えず、理由が欄の下に出る。
// 計算の表の全部は tests/unit/book-number-1154.test.js。
import { test, expect } from './helpers/test-base.js';
import { waitForAppLoaded } from './helpers/app-misc.js';

const LENGTH = '10桁か、978 で始まる13桁の番号を入力してください。';
const CHECKSUM = '番号が正しくありません。13桁の数字を確かめてください。';
const ISBN979 = '979 で始まる番号は登録できません。10桁の番号を入力してください。';

const savedAsins = (page) => page.evaluate(() => {
    const lib = JSON.parse(localStorage.getItem('virtualBookshelf_library') || 'null');
    return ((lib && lib.books) || []).map((b) => b.asin).sort();
});
const expectSaved = (page, want) => expect.poll(() => savedAsins(page), { message: '保存された番号' }).toEqual([...want].sort());
const status = (page) => page.locator('#asin-status');

async function openAdd(page) {
    await page.goto('index.html');
    await waitForAppLoaded(page, { books: 0 });
    await page.locator('#dashboard-welcome [data-dw="manual"]').click();
    await expect(page.locator('#add-book-modal')).toHaveClass(/show/);
}
async function enter(page, number, title) {
    await page.locator('#manual-asin').fill(number);
    await page.locator('#manual-title').fill(title);
    await page.locator('#add-manually').click();
}
/** 登録されず、理由が欄の下に見えて、欄の値はそのまま直せる */
async function expectRefused(page, number, reason, saved) {
    await enter(page, number, `登録されない本 ${number}`);
    await expect(status(page)).toHaveText(reason);
    await expect(status(page)).toBeInViewport();
    await expect(page.locator('#manual-asin')).toHaveValue(number);
    await expect(page.locator('#manual-asin')).toBeFocused();
    expect(await savedAsins(page)).toEqual([...saved].sort());
    await expect(page.locator('.toast', { hasText: number })).toHaveCount(0);
}

test.describe('パソコン', () => {
    test.use({ viewport: { width: 1280, height: 800 }, isMobile: false, hasTouch: false });

    test('登録できる番号: 10桁・末尾X・小文字・「-」や空白入り・978 の13桁は、正しい10桁で登録される', async ({ page }) => {
        await openAdd(page);
        const saved = [];
        for (const [what, number, asin] of [
            ['10桁', 'B0NUM11541', 'B0NUM11541'],
            ['末尾X', '410101003X', '410101003X'],
            ['小文字', 'b0abcd1234', 'B0ABCD1234'],
            ['「-」入りの10桁', '4-10-101013-7', '4101010137'],
            ['空白入りの978・末尾がXになる', ' 978 0 8044 2957 3 ', '080442957X'],
            ['978 の13桁', '9784003101018', '4003101014'],
        ]) {
            await test.step(`${what}: ${number}`, async () => {
                await enter(page, number, `本 ${asin}`);
                saved.push(asin);
                await expectSaved(page, saved);
                await expect(page.locator('.toast', { hasText: `「本 ${asin}」を追加しました。` })).toBeVisible();
                await expect(page.locator('#manual-asin')).toHaveValue('');
            });
        }
        await test.step('登録済みの本を978 の13桁で入れても、2冊にならない', async () => {
            await enter(page, '978-4-10-101013-7', '同じ本');
            await expect(status(page)).toHaveText('この本はすでに蔵書にあります。');
            await expect(status(page)).toBeVisible();
            expect(await savedAsins(page)).toEqual([...saved].sort());
        });
    });

    test('登録できない番号: 979・合わない13桁・足りない桁・余る桁は、登録されず理由が欄の下に出る', async ({ page }) => {
        await openAdd(page);
        for (const [number, reason] of [
            ['9791032700006', ISBN979],
            ['9784101010130', CHECKSUM],
            ['410101013', LENGTH],
            ['978410101013', LENGTH],
            ['B0NUM115412', LENGTH],
        ]) await test.step(number, async () => expectRefused(page, number, reason, []));
        await test.step('直して入れると登録され、理由は消える', async () => {
            await enter(page, '9784101010137', '直した本');
            await expectSaved(page, ['4101010137']);
            await expect(status(page)).toBeHidden();
        });
    });

    test('本の詳細の編集: 13桁は正しい10桁に直って保存され、合わない13桁では番号が変わらない', async ({ page }) => {
        await openAdd(page);
        await enter(page, 'B0NUM11549', '番号を直す本');
        await expectSaved(page, ['B0NUM11549']);
        await page.locator('#add-book-modal-close').click();
        await expect(page.locator('#add-book-modal')).not.toHaveClass(/show/);
        const openShelf = async () => {
            await page.locator('#sidebar-bookshelf-tree .tree-node[data-bookshelf-id="all"] .bsr-label').click();
            await expect(page.locator('body')).toHaveClass(/app-view-bookshelf/);
        };
        await openShelf();
        await page.locator('#bookshelf > .book-item[data-asin="B0NUM11549"]').click();
        const pane = page.locator('#book-detail-pane');
        await page.locator('#app-detail .edit-mode-btn').click();
        await pane.locator('.edit-original-asin').fill('9784101010130');
        await page.locator('#app-detail .cancel-edit-btn').click();
        await expect(page.locator('.toast', { hasText: CHECKSUM })).toBeVisible();
        expect(await savedAsins(page)).toEqual(['B0NUM11549']);
        await expect(pane.locator('.edit-original-asin')).toHaveValue('9784101010130');
        await pane.locator('.edit-original-asin').fill('978-4-10-101003-8');
        await page.locator('#app-detail .cancel-edit-btn').click();
        await expectSaved(page, ['410101003X']);
        // 番号を変えて保存すると詳細は閉じる。本棚から開き直すと、直った番号が基本情報に出る
        await expect(pane.locator('.edit-original-asin')).toHaveCount(0);
        await openShelf();
        await page.locator('#bookshelf > .book-item[data-asin="410101003X"]').click();
        await expect(pane.locator('.bd-meta')).toContainText('410101003X');
    });
});

test.describe('スマホ', () => {
    test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });

    test('978 の13桁が正しい10桁で登録され、合わない13桁は理由が画面の中に出る', async ({ page }) => {
        await openAdd(page);
        await expectRefused(page, '9784101010130', CHECKSUM, []);
        await enter(page, '9784101010137', 'スマホで登録した本');
        await expectSaved(page, ['4101010137']);
        await expect(page.locator('#manual-asin')).not.toHaveAttribute('maxlength', /.*/);
    });
});
