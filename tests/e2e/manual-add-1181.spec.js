// イシュー#1181: 本を手動で追加する小窓。足せない理由は、その欄のすぐ下に赤い字で出し、直すまで残す。
// 直す前は、番号の理由が5秒で消え、タイトルと読了日の理由は下に出て消える知らせだけで、どの欄の事かが後から分からなかった。
// 足した後は、知らせを出して欄を空にし、続けて次の1冊を打てる。打った字は、×・Esc・「戻る」のどれで閉じても、捨てる前に確かめる。
// 操作は全部画面から行う。位置は、同じ実行で測った2つの箱どうしを比べる。
import { test, expect } from './helpers/test-base.js';
import { bootAppForTest } from './helpers/gate-setup.js';
import { openSettingsByClick } from './helpers/settings.js';
import { openDrawer } from './helpers/nav.js';
import { bootWithPluginStore } from './helpers/plugin-store.js';
import { createHubStateForTest, seedHubDataForTest, seedHubLoginForTest, mockHubForTest, waitForHubStartupForTest, hubStoreForTest } from './helpers/gate-hub.js';

const OWNED = 'B000000002'; // 蔵書に在る本
const NEW = { asin: 'B0NEW11811', title: '手で足す本' };
const LENGTH = '10桁か、978 で始まる13桁の番号を入力してください。';
const DUPLICATE = 'この本はすでに蔵書にあります。';
const NO_TITLE = 'タイトルが空です。';
const NO_DATE = '読了日が空です。';

const PC = { name: 'パソコン1280', use: { viewport: { width: 1280, height: 800 } } };
const PHONE = { name: 'スマホ390', use: { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true } };

const modal = (page) => page.locator('#add-book-modal');
const number = (page) => page.locator('#manual-asin');
const title = (page) => page.locator('#manual-title');
const date = (page) => page.locator('#manual-acquired-date');
const choice = (page, name) => modal(page).getByRole('radio', { name });
const addButton = (page) => page.locator('#add-manually');
const reason = (page, text) => modal(page).getByText(text, { exact: true });
const shelfCount = (page) => page.locator('#sidebar-bookshelf-tree [data-bookshelf-id="all"] .bsr-count');
const boxOf = (locator) => locator.evaluate((el) => { const { top, bottom, left, right } = el.getBoundingClientRect(); return { top, bottom, left, right }; });

/** 模擬のハブに本を3冊置いて起動する */
async function boot(page) {
    const hub = createHubStateForTest();
    seedHubDataForTest(hub);
    const put = (path, change) => {
        const entry = hub.files.get(path);
        const data = JSON.parse(entry.content);
        change(data);
        entry.content = JSON.stringify(data);
    };
    put('private/library.json', (d) => { d.books = d.books.slice(0, 3); d.metadata.totalBooks = 3; });
    put('private/bookshelves/all.json', (d) => { d.books = d.books.slice(0, 3); });
    await seedHubLoginForTest(page, hub, { method: 'hub', library: false });
    await mockHubForTest(page, hub);
    await bootAppForTest(page);
    await waitForHubStartupForTest(page);
    await expect(shelfCount(page)).toHaveText('3');
    return hubStoreForTest(hub);
}

async function openManualAdd(page) {
    await openSettingsByClick(page, 'library-section');
    await page.locator('#add-book-manually').click();
    await expect(modal(page)).toHaveClass(/show/);
}

/** 理由が、欄のすぐ下 (欄と、次に在る物の間) に出ていて、欄と結び付いている */
async function expectUnder(page, text, { above, field, below }) {
    await expect(reason(page, text), text).toBeVisible();
    await expect(field).toHaveAttribute('aria-invalid', 'true');
    await expect(field, '欄の説明として読まれる').toHaveAccessibleDescription(text);
    const [a, r, b] = [await boxOf(above), await boxOf(reason(page, text)), await boxOf(below)];
    expect(r.top, `「${text}」は欄の下`).toBeGreaterThanOrEqual(a.bottom);
    expect(r.bottom, `「${text}」は次の物の上`).toBeLessThanOrEqual(b.top);
}
const underNumber = (page) => ({ above: number(page), field: number(page), below: modal(page).getByText('商品 URL の10桁か本の ISBN です。') });
const underTitle = (page) => ({ above: title(page), field: title(page), below: modal(page).getByText('著者（任意）') });
const underDate = (page) => ({ above: modal(page).getByText('なし（読んでいない）'), field: date(page), below: modal(page).getByText('日付か「不明」で読了になります。') });

const authors = (page) => page.locator('#manual-authors');
const imageUrl = (page) => page.locator('#manual-image-url');
const fetchButton = (page) => page.locator('#fetch-book-info');
const toastOf = (page, text) => page.locator('.toast').getByText(text, { exact: true });
const confirmBox = (page) => page.locator('.cfm-overlay');
const DISCARD = '入力した内容を破棄しますか？';
const CLOSE_BY = [
    ['×', (page) => page.locator('#add-book-modal-close').click()],
    ['Esc', (page) => page.keyboard.press('Escape')],
    ['戻る', (page) => page.goBack()],
];

async function expectEmptyForm(page) {
    for (const field of [number, title, authors, imageUrl, date]) await expect(field(page)).toHaveValue('');
    await expect(choice(page, 'なし')).toBeChecked();
}

/** Google Books の返事を試験の側で握る。answer(題) で返す (null は「見つからない」) */
async function holdBookInfo(page) {
    const waiting = [];
    await page.route('https://www.googleapis.com/books/v1/volumes**', (route) => new Promise((done) => {
        waiting.push((volumeInfo) => route.fulfill({ json: volumeInfo ? { items: [{ volumeInfo }] } : { totalItems: 0 } }).catch(() => {}).then(done));
    }));
    return {
        arrived: (n) => expect.poll(() => waiting.length).toBeGreaterThanOrEqual(n),
        /** 今と、この後に来る問い合わせの全部に返す (1回の取得で何度か聞く事がある) */
        async answer(volumeInfo) {
            await expect.poll(async () => { const n = waiting.length; while (waiting.length) await waiting.shift()(volumeInfo); await page.waitForTimeout(300); return n + waiting.length; }).toBe(0);
        },
    };
}

// ---- 入口ごと (保存先の模擬のファイルで、足した先を見る)

const SHELF_BOOKS = ['B0MA118101', 'B0MA118102'].map((asin, i) => ({
    asin, title: `見本の本 ${i}`, authors: '著者', acquiredTime: 1735657200000 + i, readStatus: 'UNKNOWN', productImage: '', source: 'fixture', addedDate: 1700000000000,
}));
const SHELF_FILES = {
    'private/bookshelves.json': JSON.stringify({ bookshelves: [
        { internalId: 'psall001', slug: 'all', name: 'すべて', isSpecial: true },
        { internalId: 'ma1181a', slug: 'work', name: '仕事', parent: 'psall001' },
    ] }),
    'private/bookshelves/work.json': JSON.stringify({ books: [SHELF_BOOKS[0].asin] }),
};
async function openShelf(page, id, name) {
    const narrow = page.viewportSize().width <= 900;
    if (narrow) await openDrawer(page);
    await page.locator(`#sidebar-bookshelf-tree .tree-node[data-bookshelf-id="${id}"] .bsr-label`).click();
    await expect(page.locator('#current-bookshelf-title')).toHaveText(name);
    if (narrow) await expect(page.locator('#sidebar-bookshelf-tree')).not.toBeInViewport();
}
const fromMore = async (page, act) => {
    await page.locator('#shelf-more').click();
    await page.locator(`#shelf-more-menu [data-act="${act}"]`).click();
};
const atShelf = (name) => async (page) => {
    await expect(page.locator('body')).toHaveClass(/app-view-bookshelf/);
    await expect(page.locator('#current-bookshelf-title')).toHaveText(name);
    await expect(page.locator('#settings-modal')).not.toHaveClass(/show/);
};
const ADDED = `「${NEW.title}」を追加しました。`;
const ENTRIES = [
    { name: '自分の本棚の「…」', open: async (page) => { await openShelf(page, 'work', '仕事'); await fromMore(page, 'manual-here'); },
        toast: `「${NEW.title}」を「仕事」に追加しました。`, inShelf: true, back: atShelf('仕事') },
    { name: '自動の本棚の「…」', open: async (page) => { await openShelf(page, '~favorites', 'お気に入り'); await fromMore(page, 'manual'); },
        toast: `${ADDED}「お気に入り」には条件に合う本だけが入ります。`, back: atShelf('お気に入り') },
    { name: 'ホームの手順の箱', books: [], open: async (page) => page.locator('.dw-actions').getByRole('button', { name: '本を手動で追加' }).filter({ visible: true }).click(),
        toast: ADDED, back: async (page) => { await expect(page.locator('body')).toHaveClass(/app-view-main/); await expect(page.locator('#settings-modal')).not.toHaveClass(/show/); } },
    { name: '設定の「蔵書」', open: openManualAdd,
        toast: ADDED, back: async (page) => { await expect(page.locator('#settings-modal')).toHaveClass(/show/); await expect(page.locator('#add-book-manually')).toBeVisible(); } },
    { name: '検索の窓', open: async (page) => {
        await openShelf(page, 'work', '仕事');
        await page.keyboard.press('Control+k');
        await page.locator('#cmdk-input').fill('本を手動で追加');
        await expect(page.locator('#cmdk-results .cmdk-item.is-active')).toContainText('本を手動で追加');
        await page.keyboard.press('Enter');
    }, toast: ADDED, back: atShelf('仕事') },
    { name: '左の列の「＋」', open: async (page) => {
        await openShelf(page, 'work', '仕事');
        if (page.viewportSize().width <= 900) await openDrawer(page);
        await page.locator('#sidebar-add-bookshelf').click();
        await page.locator('#sidebar-add-menu [data-act="manual"]').click();
    }, toast: ADDED, back: atShelf('仕事') },
];

for (const { name, use } of [PC, PHONE]) {
    test.describe(name, () => {
        test.use(use);

        test('1181-N1 足すと知らせが出て欄が空になり、開いたまま次の1冊を足せる。読み直しても2冊とも残る', async ({ page }) => {
            const store = await boot(page);
            await openManualAdd(page);
            const SECOND = { asin: 'B0NEW11812', title: '続けて足す<b>本</b>' };
            await number(page).fill(NEW.asin);
            await title(page).fill(NEW.title);
            await authors(page).fill('著者');
            await imageUrl(page).fill('https://example.invalid/cover.jpg');
            await date(page).fill('2026-03-04');
            await addButton(page).click();
            await expect(toastOf(page, ADDED)).toBeVisible();
            await expect(modal(page)).toHaveClass(/show/);
            await expect(page.locator('#add-book-results'), '緑の箱は出ない').toBeHidden();
            await expectEmptyForm(page);
            await expect(number(page)).toBeFocused();

            await number(page).pressSequentially(SECOND.asin);
            await title(page).fill(SECOND.title);
            await addButton(page).click();
            await expect(toastOf(page, `「${SECOND.title}」を追加しました。`), '題は字のまま出る').toBeVisible();
            await expectEmptyForm(page);
            await expect(shelfCount(page)).toHaveText('5');

            const saved = () => (store.readJSON('private/library.json').books || []).filter((b) => b.asin.startsWith('B0NEW1181')).map((b) => [b.asin, b.title]);
            await expect.poll(saved, { timeout: 15_000 }).toEqual([[NEW.asin, NEW.title], [SECOND.asin, SECOND.title]]);
            await page.waitForTimeout(2000); // 保存が止んでから読み直す
            await page.reload();
            await waitForHubStartupForTest(page);
            await expect(shelfCount(page)).toHaveText('5');
            expect(store.readJSON('private/bookshelves/all.json').books.slice(0, 2)).toEqual([SECOND.asin, NEW.asin]);
        });

        for (const [way, close] of CLOSE_BY) {
            test(`1181-N2 ${way}で閉じる時、打った字が在れば確かめ、何も打っていない時と足した後は確かめない`, async ({ page }) => {
                await boot(page);
                await openManualAdd(page);
                await close(page);
                await expect(modal(page)).not.toHaveClass(/show/);
                await expect(confirmBox(page)).toHaveCount(0);

                await page.locator('#add-book-manually').click();
                await title(page).fill('打ちかけの題');
                await close(page);
                await expect(confirmBox(page)).toContainText(DISCARD);
                await confirmBox(page).getByRole('button', { name: '編集を続ける' }).click();
                await expect(confirmBox(page)).toHaveCount(0);
                await expect(modal(page)).toHaveClass(/show/);
                await expect(title(page)).toHaveValue('打ちかけの題');
                // 読了日だけを選び替えた時も、字を打ったのと同じ
                await title(page).fill('');
                await choice(page, '不明').check();
                await close(page);
                await expect(confirmBox(page)).toContainText(DISCARD);
                await confirmBox(page).getByRole('button', { name: '破棄する' }).click();
                await expect(modal(page)).not.toHaveClass(/show/);
                await expect(page.locator('#add-book-manually'), '設定へ戻る').toBeVisible();

                await page.locator('#add-book-manually').click();
                await expectEmptyForm(page);
                await number(page).fill(NEW.asin);
                await title(page).fill(NEW.title);
                await addButton(page).click();
                await expect(toastOf(page, ADDED)).toBeVisible();
                await close(page);
                await expect(modal(page)).not.toHaveClass(/show/);
                await expect(confirmBox(page)).toHaveCount(0);
                await expect(page.locator('#add-book-manually')).toBeVisible();
            });
        }

        for (const entry of ENTRIES) {
            test(`1181-N3 ${entry.name}から足すと、足した先のとおりに知らせ、閉じると元の所へ戻る`, async ({ page }) => {
                const { store } = await bootWithPluginStore(page, { books: entry.books || SHELF_BOOKS, files: SHELF_FILES });
                await entry.open(page);
                await expect(modal(page)).toHaveClass(/show/);
                await number(page).fill(NEW.asin);
                await title(page).fill(NEW.title);
                await addButton(page).click();
                await expect(toastOf(page, entry.toast)).toBeVisible();
                await expect(page.locator('.toast', { hasText: 'すべての本' })).toHaveCount(0);
                const inFile = (slug) => JSON.parse(store.get(`private/bookshelves/${slug}.json`) || '{"books":[]}').books.includes(NEW.asin);
                await expect.poll(() => inFile('all'), { timeout: 15_000 }).toBe(true);
                expect(inFile('work')).toBe(!!entry.inShelf);
                await page.locator('#add-book-modal-close').click();
                await expect(modal(page)).not.toHaveClass(/show/);
                await entry.back(page);
            });
        }

        test('1181-N4 タイトル・著者・表紙の欄の Enter で足される。変換を確定する Enter では足されない', async ({ page, browserName }) => {
            await boot(page);
            await openManualAdd(page);
            for (const [i, field] of [title, authors, imageUrl].entries()) {
                const book = { asin: `B0NEW1182${i}`, title: `Enter で足す本 ${i}` };
                await number(page).fill(book.asin);
                await title(page).fill(book.title);
                await field(page).focus();
                // Safari は、変換を確定した Enter を isComposing:false・keyCode 229 で届ける
                await field(page).evaluate((el) => {
                    const e = new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true });
                    Object.defineProperty(e, 'keyCode', { value: 229 });
                    el.dispatchEvent(e);
                });
                await expect(shelfCount(page)).toHaveText(String(3 + i));
                await expect(number(page)).toHaveValue(book.asin);
                await field(page).press('Enter');
                await expect(toastOf(page, `「${book.title}」を追加しました。`)).toBeVisible();
                await expect(shelfCount(page)).toHaveText(String(4 + i));
                await expect(number(page)).toBeFocused();
                await expect(addButton(page)).toBeEnabled();
            }
            if (browserName !== 'chromium') return; // 本物の変換は CDP でだけ作れる
            await number(page).fill('B0NEW11829');
            const cdp = await page.context().newCDPSession(page);
            await title(page).focus();
            await cdp.send('Input.imeSetComposition', { text: 'へんかん', selectionStart: 4, selectionEnd: 4 });
            await expect(title(page)).toHaveValue('へんかん');
            await cdp.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 229 });
            await cdp.send('Input.insertText', { text: '変換' });
            await expect(title(page)).toHaveValue('変換');
            await expect(shelfCount(page)).toHaveText('6');
            await title(page).press('Enter');
            await expect(toastOf(page, '「変換」を追加しました。')).toBeVisible();
            await expect(shelfCount(page)).toHaveText('7');
        });

        test('1181-N5 ［自動取得］に失敗しても、打ってあったタイトルと著者が残る。取れた時は入る', async ({ page }) => {
            await boot(page);
            const info = await holdBookInfo(page);
            await openManualAdd(page);
            await number(page).fill(NEW.asin);
            await title(page).fill('打った題');
            await authors(page).fill('打った著者');
            await fetchButton(page).click();
            await expect(fetchButton(page)).toBeDisabled();
            await info.arrived(1);
            await info.answer(null);
            await expect(modal(page).getByText('書籍情報を取得できませんでした。手動で入力してください。')).toBeVisible();
            await expect(title(page)).toHaveValue('打った題');
            await expect(authors(page)).toHaveValue('打った著者');
            await expect(fetchButton(page)).toBeEnabled();

            await fetchButton(page).click();
            await info.arrived(1);
            await info.answer({ title: '取れた題', authors: ['取れた著者'] });
            await expect(title(page)).toHaveValue('取れた題');
            await expect(authors(page)).toHaveValue('取れた著者');
        });

        test('1181-N6 ［自動取得］を待つ間に足しても、後から届いた前の本の題は、空にした欄に入らない', async ({ page }) => {
            await boot(page);
            const info = await holdBookInfo(page);
            await openManualAdd(page);
            await number(page).fill(NEW.asin);
            await fetchButton(page).click();
            await info.arrived(1);
            await title(page).fill(NEW.title);
            await addButton(page).click();
            await expect(toastOf(page, ADDED)).toBeVisible();
            await expectEmptyForm(page);
            await expect(fetchButton(page), '次の本の番号で取りに行ける').toBeEnabled();
            await info.answer({ title: '遅れて届いた題', authors: ['遅れて届いた著者'] });
            await expectEmptyForm(page);
            await expect(page.locator('#asin-status')).toBeHidden();

            // 番号を打ち替えた時も、前の番号の返事は入れない
            await number(page).fill('B0NEW11813');
            await fetchButton(page).click();
            await info.arrived(1);
            await number(page).fill('B0NEW11814');
            await expect(page.locator('#asin-status')).toBeHidden();
            await info.answer({ title: '遅れて届いた題', authors: ['遅れて届いた著者'] });
            await expect(title(page)).toHaveValue('');

            // 待つ間に番号の理由が出たら、後から届いた返事で消さない
            await number(page).fill(OWNED);
            await fetchButton(page).click();
            await info.arrived(1);
            await addButton(page).click();
            await expect(reason(page, DUPLICATE)).toBeVisible();
            await info.answer(null);
            await expect(reason(page, DUPLICATE)).toBeVisible();
        });

        test('1181-N7 ［追加中］の間に閉じても知らせが出て、次に開くとボタンは［追加する］に戻っている', async ({ page }) => {
            await boot(page);
            await openManualAdd(page);
            await number(page).fill(NEW.asin);
            await title(page).fill(NEW.title);
            // ［追加中］は短いので、押してから閉じるまでをページの中で続ける
            const during = await addButton(page).evaluate(async (button) => {
                button.click();
                await new Promise((done) => setTimeout(done, 50));
                const text = button.textContent;
                document.getElementById('add-book-modal-close').click();
                return text;
            });
            expect(during).toBe('追加中');
            await expect(modal(page)).not.toHaveClass(/show/);
            await expect(confirmBox(page)).toHaveCount(0);
            await expect(toastOf(page, ADDED)).toBeVisible();
            await expect(shelfCount(page)).toHaveText('4');
            await page.locator('#add-book-manually').click();
            await expect(addButton(page)).toHaveText('追加する');
            await expect(addButton(page)).toBeEnabled();
            await expectEmptyForm(page);
        });

        test('1181-R1 当たる理由が全部、その欄のすぐ下に出て、5秒を過ぎても残り、直した欄の分だけ消える', async ({ page }) => {
            await boot(page);
            await openManualAdd(page);
            await expect(modal(page).getByRole('heading', { name: '本を手動で追加' })).toBeVisible();

            await number(page).fill('12345');
            await choice(page, '日付').check();
            await addButton(page).click();
            await expectUnder(page, LENGTH, underNumber(page));
            await expectUnder(page, NO_TITLE, underTitle(page));
            await expectUnder(page, NO_DATE, underDate(page));
            await expect(number(page), '理由の出た一番上の欄').toBeFocused();
            await expect(page.locator('.toast', { hasText: '空です。' })).toHaveCount(0);

            // 番号の理由は、前は5秒で消えた
            await page.waitForTimeout(5500);
            for (const text of [LENGTH, NO_TITLE, NO_DATE]) await expect(reason(page, text)).toBeVisible();

            await title(page).pressSequentially('手');
            await expect(reason(page, NO_TITLE)).toBeHidden();
            await expect(title(page)).not.toHaveAttribute('aria-invalid');
            await expect(reason(page, LENGTH)).toBeVisible();
            await choice(page, '不明').check();
            await expect(reason(page, NO_DATE)).toBeHidden();
            await number(page).fill(OWNED);
            await expect(reason(page, LENGTH)).toBeHidden();

            await addButton(page).click();
            await expectUnder(page, DUPLICATE, underNumber(page));
            await expect(page.locator('.toast', { hasText: '追加できませんでした' })).toHaveCount(0);
            await expect(shelfCount(page)).toHaveText('3');
        });

        test('1181-R2 閉じて開くと、理由は残っていない', async ({ page }) => {
            await boot(page);
            await openManualAdd(page);
            await choice(page, '日付').check();
            await addButton(page).click();
            for (const text of ['ASIN が空です。', NO_TITLE, NO_DATE]) await expect(reason(page, text)).toBeVisible();
            await choice(page, 'なし').check(); // 開いた時と同じ中身にして閉じる
            await page.locator('#add-book-modal-close').click();
            await expect(modal(page)).not.toHaveClass(/show/);

            await page.locator('#add-book-manually').click();
            await expect(modal(page)).toHaveClass(/show/);
            await expect(title(page)).toBeVisible();
            await expect(modal(page).getByText(/空です。$/).filter({ visible: true })).toHaveCount(0);
            await expect(modal(page).locator('[aria-invalid]')).toHaveCount(0);
        });

        test('1181-R5 中を下まで送っても、見出しと × が残り、× で閉じられる', async ({ page }) => {
            await boot(page);
            await page.setViewportSize({ width: page.viewportSize().width, height: 480 });
            await openManualAdd(page);
            const heading = modal(page).getByRole('heading', { name: '本を手動で追加' });
            const [headingBefore, numberBefore] = [await boxOf(heading), await boxOf(number(page))];
            await addButton(page).scrollIntoViewIfNeeded();
            expect((await boxOf(number(page))).top, '中は送られている').toBeLessThan(numberBefore.top);
            expect((await boxOf(heading)).top, '見出しは動かない').toBe(headingBefore.top);
            const onTop = await heading.evaluate((el) => { const r = el.getBoundingClientRect(); return el.contains(document.elementFromPoint(r.left + 30, r.top + r.height / 2)); });
            expect(onTop, '見出しの上に中身が重ならない').toBe(true);
            await page.locator('#add-book-modal-close').click();
            await expect(modal(page)).not.toHaveClass(/show/);
        });

        test('1181-R3 ［追加する］は、押した後は［追加中］で押せず、2度押しでも1冊だけ足して元の字に戻る', async ({ page }) => {
            await boot(page);
            await openManualAdd(page);
            await number(page).fill(NEW.asin);
            await title(page).fill(NEW.title);
            // ［追加中］の間は短いので、ボタンの字と押せるかの移り変わりを控える
            await addButton(page).evaluate((button) => {
                window.__e2e1181 = [];
                new MutationObserver(() => window.__e2e1181.push(`${button.textContent.trim()}:${button.disabled}`))
                    .observe(button, { attributes: true, attributeFilter: ['disabled'], childList: true, subtree: true });
            });
            await addButton(page).dblclick();
            await expect(shelfCount(page)).toHaveText('4');
            await expect.poll(() => page.evaluate(() => window.__e2e1181)).toContain('追加中:true');
            await expect(addButton(page)).toHaveText('追加する');
            await expect(addButton(page)).toBeEnabled();
            await expect(modal(page).locator('[aria-invalid]'), '2回目の押しを受けていない').toHaveCount(0);
            await expect(page.locator('.toast', { hasText: '追加できませんでした' })).toHaveCount(0);
            await expect(shelfCount(page)).toHaveText('4');
        });
    });
}

test.describe('小窓の中に収まる', () => {
    test.use(PC.use);

    test('1181-R4 高さ800で番号の理由が出ても、［追加する］が小窓の下の端の中に在る', async ({ page }) => {
        await boot(page);
        await openManualAdd(page);
        await number(page).fill('12345');
        await title(page).fill(NEW.title);
        await addButton(page).click();
        await expect(reason(page, LENGTH)).toBeVisible();
        const [content, button] = [await boxOf(modal(page).locator('.modal-content')), await boxOf(addButton(page))];
        expect(button.bottom).toBeLessThan(content.bottom);
        expect(content.bottom).toBeLessThanOrEqual(800);
    });
});
