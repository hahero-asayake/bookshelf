// イシュー#1181: 本を手動で追加する小窓。足せない理由は、その欄のすぐ下に赤い字で出し、直すまで残す。
// 直す前は、番号の理由が5秒で消え、タイトルと読了日の理由は下に出て消える知らせだけで、どの欄の事かが後から分からなかった。
// 操作は全部画面から行う。位置は、同じ実行で測った2つの箱どうしを比べる。
import { test, expect } from './helpers/test-base.js';
import { bootAppForTest } from './helpers/gate-setup.js';
import { openSettingsByClick } from './helpers/settings.js';
import { createHubStateForTest, seedHubDataForTest, seedHubLoginForTest, mockHubForTest, waitForHubStartupForTest } from './helpers/gate-hub.js';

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

for (const { name, use } of [PC, PHONE]) {
    test.describe(name, () => {
        test.use(use);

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
