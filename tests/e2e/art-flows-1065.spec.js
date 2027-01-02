// イシュー#1065: 記事エディタの3つの流れを、画面の口だけを押して通す (PC 1280 と スマホ 390)。
//  ア 新しく書いて、文章と本2冊を入れ、配色を選んで push する
//  イ push済みの記事の文章を直して出し直す
//  ウ 30本の中から探し、2本選んでまとめて push する
// 押す回数は、始まり＝一覧が開いた所・終わり＝一覧へ戻った所 (ウは確かめの箱を進めた所) で数える。欄に字を打つための1回は数えない
// (ウの「探す欄」だけは押す数に入れる)。初回だけの「無料プラン」の確かめ1回は、ア・イでは含み、ウでは含まない (案の数え方と同じ)。上限は、組み直しの案を決めた時の数 (17・7・6)。
import { test, expect } from './helpers/test-base.js';
import { canvas, getArtBlocks, setArtTextFsEditorValue, waitForArtTextFsEditor } from './helpers/art-editor.js';
import { bootAppForTest } from './helpers/gate-setup.js';
import { waitForHubStartupForTest, createHubStateForTest, seedHubDataForTest, seedHubLoginForTest, mockHubForTest } from './helpers/gate-hub.js';

const ARTICLES_PATH = 'private/publish/articles.json';
const BASE = Date.UTC(2026, 10, 1, 0, 0, 0);

function article(asin, i, title, extra = {}) {
    return {
        id: `f${i}`, slug: `f${i}`, publicId: null, title, tags: [],
        blocks: [{ id: `t${i}`, type: 'text', markdown: '初めの本文' }, { id: `b${i}`, type: 'book', asin, show: { shortMemo: true, rating: true } }],
        theme: { layout: 'book-a-shelf-a', color: 'gold-white' }, sourceShelfId: null,
        published: false, createdAt: BASE + i * 1000, updatedAt: BASE + i * 1000 + 500, lastBuiltAt: null, ...extra,
    };
}
const pushed = (i) => ({ published: true, publicId: `pubf${i}xxxxx`, lastBuiltAt: BASE + i * 1000 + 501 });

async function boot(page, makeArticles) {
    const hub = createHubStateForTest();
    seedHubDataForTest(hub);
    const asin = JSON.parse(hub.files.get('private/library.json').content).books[0].asin;
    hub.seq += 1;
    hub.files.set(ARTICLES_PATH, { content: JSON.stringify({ articles: makeArticles(asin) }), etag: `"v${hub.seq}"` });
    await seedHubLoginForTest(page, hub, { method: 'hub', library: false });
    await mockHubForTest(page, hub);
    await bootAppForTest(page);
    await waitForHubStartupForTest(page);
    await page.evaluate(() => window.bookshelf.openPublishPagesModal());
    await expect(page.locator('#art-list-view')).toBeVisible();
    return hub;
}

// 押した所を数える。数えるのはここを通した物だけ＝流れの中の操作は全部これで押す
function counter() {
    const steps = [];
    return { steps, tap: async (what, loc) => { await loc.click(); steps.push(what); } };
}
const cards = (page) => page.locator('#art-list .pp-card');
const published = (hub) => (hub.publishes || []).length;

for (const vp of [{ name: 'PC 1280', width: 1280, height: 800 }, { name: 'スマホ 390', width: 390, height: 844 }]) {
    test.describe(`記事エディタの3つの流れ (イシュー#1065・${vp.name})`, () => {
        test.use({ viewport: { width: vp.width, height: vp.height } });

        // 書く画面から push して一覧へ戻るまで
        async function pushFromEditor(page, hub, tap) {
            await tap('送信する', page.locator('#art-pub-go'));
            await tap('確かめの箱（無料プラン）', page.getByRole('button', { name: '同意して送信' }));
            await expect(page.locator('#art-pub-title-text')).toHaveText('送信しました', { timeout: 15000 });
            await expect(page.locator('#art-pub-url')).toHaveText(/^https:\/\/bookshelf\.asayake\.org\/hahero\/[^/]+\/$/);
            await tap('一覧へ', page.locator('#art-fin-to-list'));
            await expect(page.locator('#art-list-view')).toBeVisible();
            expect(published(hub)).toBe(1);
        }

        test('ア 記事0本の一覧から、新しく書いて本を2冊入れ、配色を選んで push する (17回以内)', async ({ page }, info) => {
            const hub = await boot(page, () => []);
            await expect(cards(page)).toHaveCount(0);
            const { tap, steps } = counter();
            await tap('新しい記事', page.locator('#art-new'));
            await canvas(page).locator('.article > h1').first().click(); // 題を打つための1回 (数えない)
            await canvas(page).locator('input.art-cv-title').fill('雨の日に読みたい二冊');
            await canvas(page).locator('input.art-cv-title').blur();
            await tap('＋', canvas(page).locator('.art-cv-ins-btn').last());
            await tap('文章', page.locator('#art-add-sheet [data-block-type="text"]'));
            await waitForArtTextFsEditor(page);
            await setArtTextFsEditorValue(page, '外に出られない日に、ゆっくり開く本を選びました。');
            await tap('完了（文章）', page.locator('#art-fs-done'));
            await expect(canvas(page).locator('.article')).toContainText('ゆっくり開く本');
            await tap('＋', canvas(page).locator('.art-cv-ins-btn').last());
            await tap('本棚', page.locator('#art-add-sheet [data-block-type="shelf"]'));
            const items = page.locator('#art-drawer-list .art-drawer-item');
            await tap('本1冊目', items.nth(0));
            await tap('本2冊目', items.nth(1));
            await expect.poll(async () => ((await getArtBlocks(page)).find((b) => b.type === 'shelf') || { items: [] }).items.length).toBe(2);
            if (await page.locator('#art-sheet-close').isVisible()) await tap('引き出しを閉じる', page.locator('#art-sheet-close'));
            await tap('完了（本棚）', page.locator('#art-fs-done'));
            await expect(page.locator('#art-needs')).toBeHidden();
            await tap('仕上げと送信', page.locator('#art-publish-header'));
            await tap('見た目', page.locator('#art-look-btn'));
            const before = await page.locator('#art-fin-frame').getAttribute('data-look');
            await tap('配色', page.locator('#art-look-sheet [data-look-kind="color"][aria-checked="false"]').first());
            await expect.poll(() => page.locator('#art-fin-frame').getAttribute('data-look')).not.toBe(before);
            await tap('見た目を閉じる', page.locator('#art-look-sheet .art-look-sheet-close'));
            await pushFromEditor(page, hub, tap);
            await expect(cards(page)).toHaveCount(1);
            await expect(cards(page).first()).toContainText('雨の日に読みたい二冊');
            info.annotations.push({ type: '押した回数', description: `ア ${vp.name}: ${steps.length}回 ${steps.join(' → ')}` });
            expect(steps.length, steps.join(' → ')).toBeLessThanOrEqual(17);
        });

        test('イ 送信済の記事の文章を直して出し直す (7回以内)', async ({ page }, info) => {
            const hub = await boot(page, (asin) => [article(asin, 1, '星屑の観測所を読んで', pushed(1))]);
            await expect(cards(page).first()).toContainText('送信済');
            const { tap, steps } = counter();
            await tap('カード', cards(page).first().locator('.pp-card-art'));
            await tap('文章', canvas(page).locator('section.art-cv-blk').first().locator('p').first());
            await waitForArtTextFsEditor(page);
            await setArtTextFsEditorValue(page, '直した本文');
            await tap('完了（文章）', page.locator('#art-fs-done'));
            await tap('仕上げと送信', page.locator('#art-publish-header'));
            await expect(page.frameLocator('#art-fin-frame').locator('body')).toContainText('直した本文');
            await pushFromEditor(page, hub, tap);
            expect(hub.site.get('pubf1xxxxx/index.html').body.toString('utf-8')).toContain('直した本文'); // 同じ URL へ、直した中身が出る
            await expect(cards(page).first()).toContainText('送信済');
            info.annotations.push({ type: '押した回数', description: `イ ${vp.name}: ${steps.length}回 ${steps.join(' → ')}` });
            expect(steps.length, steps.join(' → ')).toBeLessThanOrEqual(7);
        });

        test('ウ 30本の中から探し、2本選んでまとめて push する (6回以内)', async ({ page }, info) => {
            const hub = await boot(page, (asin) => Array.from({ length: 30 }, (_, i) => article(asin, i, i % 10 === 3 && i < 20 ? `雨の日の読書 ${i}` : `ほかの記事 ${i}`)));
            await expect(cards(page)).toHaveCount(30);
            const { tap, steps } = counter();
            await tap('探す欄', page.locator('#art-list-search'));
            await page.locator('#art-list-search').fill('雨の日');
            await expect(cards(page)).toHaveCount(2);
            await tap('選ぶ', page.locator('#art-list-select'));
            await tap('1本目', cards(page).nth(0).locator('.pp-card-art'));
            await tap('2本目', cards(page).nth(1).locator('.pp-card-art'));
            await tap('送信', page.locator('#art-bulk-publish'));
            await expect(page.locator('.cfm-box')).toContainText('2件');
            await tap('確かめの箱', page.locator('.cfm-ok'));
            await page.getByRole('button', { name: '同意して送信' }).click(); // 初めての push の1回だけ出る確かめ (2回目からは無い＝数えない)
            await expect.poll(() => published(hub), { timeout: 15000 }).toBe(2);
            await expect(cards(page).filter({ hasText: '送信済' })).toHaveCount(2);
            info.annotations.push({ type: '押した回数', description: `ウ ${vp.name}: ${steps.length}回 ${steps.join(' → ')}` });
            expect(steps.length, steps.join(' → ')).toBeLessThanOrEqual(6);
        });

        test('push できない記事は、開いた時から理由が見え、面では［送信する］が押せない。本を入れると押せる', async ({ page }) => {
            const hub = await boot(page, (asin) => { const a = article(asin, 1, '本の無い記事'); a.blocks.pop(); return [a]; });
            await cards(page).first().locator('.pp-card-art').click();
            await expect(page.locator('#art-needs')).toHaveText(vp.width === 390 ? 'あと1つ' : 'あと1つ：本'); // 押す回数 0 で見える (390 は数だけ・何が足りないかは面の一覧に出る)
            await page.locator('#art-publish-header').click();
            await expect(page.locator('#art-pub-go')).toBeDisabled();
            await page.locator('.art-pub-check-row[data-check="books"]').click(); // 足りない物の行から直す所へ
            await expect(page.locator('#art-publish-modal')).toBeHidden();
            await canvas(page).locator('.art-cv-ins-btn').last().click();
            await page.locator('#art-add-sheet [data-block-type="book"]').click();
            await page.locator('#art-drawer-list .art-drawer-item').first().click();
            await expect.poll(async () => (await getArtBlocks(page)).some((b) => b.asin)).toBe(true);
            if (await page.locator('#art-fs-done').isVisible()) await page.locator('#art-fs-done').click();
            await expect(page.locator('#art-needs')).toBeHidden();
            await page.locator('#art-publish-header').click();
            await expect(page.locator('#art-pub-go')).toBeEnabled();
            expect(published(hub)).toBe(0);
        });
    });
}

test.describe('スマホの横向き (844×390)', () => {
    test.use({ viewport: { width: 844, height: 390 } });
    test('「仕上げと送信」の4行と［送信する］へ、送れば全部届く', async ({ page }) => {
        await boot(page, (asin) => [article(asin, 1, '横向きで開く記事')]);
        await cards(page).first().locator('.pp-card-art').click();
        await page.locator('#art-publish-header').click();
        for (const id of ['#art-look-btn', '#art-tag-row', '#art-fin-ad-row', '#art-pub-target-change', '#art-pub-go']) {
            await page.locator(id).scrollIntoViewIfNeeded();
            await expect(page.locator(id)).toBeInViewport({ ratio: 0.9 });
            await page.locator(id).click({ trial: true }); // 真ん中が他の物に覆われていない
        }
    });
});
