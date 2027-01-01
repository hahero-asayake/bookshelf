// イシュー#1086: 管理画面で非公開にした記事を push した時に、非公開のままである事と公開に戻す場所を知らせる。
// ハブの模擬 (gate-hub.js) の state.articleStates (管理画面の「非公開にする」に当たる) と state.autoPublish
// (「push 時に自動で公開」) で応答の states を決め、人の操作 (カードの ⋯・「仕上げとpush」の面・まとめて) で通す。
import { test, expect } from './helpers/test-base.js';
import { bootAppForTest } from './helpers/gate-setup.js';
import { enterArtEdit } from './helpers/art-editor.js';
import { createHubStateForTest, seedHubDataForTest, seedHubLoginForTest, mockHubForTest, waitForHubStartupForTest, READS_ADMIN_URL } from './helpers/gate-hub.js';

const PRIVATE_ONE = '非公開のままです（管理画面で「公開する」を選ぶと公開されます）。';
const PRIVATE_NOTE = '非公開のままです。公開するには、管理画面で「公開する」を選びます。';
const WAITING_NOTE = '公開待ち：Asayake Reads での名前が未設定です。管理画面で名前を入力すると公開されます。';
const READS_SETTINGS_URL = READS_ADMIN_URL.replace('tab=posts', 'tab=settings');
const ADMIN_NOTE = '公開する・やめるは管理画面で決めます。';

async function setup(page, { hub: opts = {}, artFinish = null } = {}) {
    const hub = createHubStateForTest();
    seedHubDataForTest(hub);
    Object.assign(hub, opts);
    if (artFinish !== null) await page.addInitScript((v) => localStorage.setItem('bookshelf.flag.artFinish', v), artFinish);
    await seedHubLoginForTest(page, hub, { method: 'hub', library: false });
    await mockHubForTest(page, hub);
    await bootAppForTest(page);
    await waitForHubStartupForTest(page);
    return hub;
}

// 本を1冊入れる (面の［pushする］は、本が無いと押せない)
async function createArticle(page, hub, title) {
    const asin = JSON.parse(hub.files.get('private/library.json').content).books[0].asin;
    return page.evaluate(async ([title, asin]) => {
        const a = await window.bookshelf.publishArticleStore.create({
            title, sourceShelfId: 'fixall001',
            blocks: [{ type: 'text', markdown: `${title}の本文` }, { type: 'book', asin, show: { shortMemo: true, rating: true } }]
        });
        return a.id;
    }, [title, asin]);
}
const publicIdOf = (page, id) => page.evaluate((id) => window.bookshelf.publishArticleStore.get(id).publicId, id);
// 管理画面で「非公開にする」を押した後と同じ応答にする
const makePrivate = async (page, hub, id) => {
    const publicId = await publicIdOf(page, id);
    expect(publicId).toBeTruthy();
    hub.articleStates = { [publicId]: 'private' };
};
const clearToasts = (page) => page.evaluate(() => document.querySelectorAll('.toast').forEach((t) => t.remove()));
const privateToasts = (page) => page.locator('.toast', { hasText: '非公開のまま' });

async function openList(page) {
    const m = page.locator('#publish-pages-modal');
    if (!(await m.evaluate((el) => el.classList.contains('show')))) await page.evaluate(() => window.bookshelf.openPublishPagesModal());
    await expect(m).toHaveClass(/show/);
}
// push を始めた後、確認が出たら進め、n 回の push がハブに届くまで待つ
async function waitForPushes(page, hub, before, n = 1) {
    await expect.poll(async () => {
        if (await page.locator('.cfm-box').isVisible()) await page.click('.cfm-ok');
        return (hub.publishes || []).length - before;
    }).toBe(n);
}
async function pushFromRow(page, hub, id) {
    await openList(page);
    const before = (hub.publishes || []).length;
    await page.locator(`#art-list .pp-card[data-id="${id}"] [data-act="more"]`).click();
    await page.locator('#art-row-menu [data-row-act="publish"]').click();
    await waitForPushes(page, hub, before);
    await expect(page.locator('.toast', { hasText: 'pushしました' })).toBeVisible();
}
// 一覧からカードを開き、「仕上げとpush」の面 (前の形なら push のパネル) から push する。箱が出た所で返す
async function pushFromFace(page, hub, id) {
    await openList(page);
    await page.locator(`#art-list .pp-card[data-id="${id}"] .pp-card-art`).click();
    await enterArtEdit(page); // 前の形は閲覧の状態で開く (push のボタンは編集の状態に出る)
    await page.locator('#art-publish-header:visible, #art-bar-publish:visible').first().click();
    await expect(page.locator('#art-publish-modal')).toHaveClass(/show/);
    await expect(page.locator('#art-pub-done')).toBeHidden();
    await expect(page.locator('#art-pub-go')).toBeEnabled();
    const before = (hub.publishes || []).length;
    await page.locator('#art-pub-go').click();
    await waitForPushes(page, hub, before);
    await expect(page.locator('#art-pub-done')).toBeVisible();
    await expect(page.locator('.toast', { hasText: 'pushしました' })).toBeVisible();
}
async function expectPrivateBox(page) {
    const row = page.locator('#art-pub-done #art-pub-private');
    await expect(row).toBeVisible();
    await expect(row).toHaveText(PRIVATE_NOTE);
    await expect(row.locator('a')).toHaveText('管理画面');
    await expect(row.locator('a')).toHaveAttribute('href', READS_ADMIN_URL);
    // 開くと404になる URL と［コピー］・いつもの案内は出さない (URL の値は入れたまま)
    for (const gone of ['.art-pub-done-label', '#art-pub-url', '#art-pub-copy', '#art-fin-admin']) await expect(page.locator(`#art-pub-done ${gone}`)).toBeHidden();
    await expect(page.locator('#art-pub-url')).toHaveAttribute('href', /^https:\/\/bookshelf\.asayake\.org\/hahero\/[^/]+\/$/);
}
// 公開待ちの時の箱 (理由と、名前を入力する所へのリンク・イシュー#1137)
async function expectWaitingBox(page) {
    const row = page.locator('#art-pub-done #art-pub-private');
    await expect(row).toBeVisible();
    await expect(row).toHaveText(WAITING_NOTE);
    await expect(row.locator('a')).toHaveAttribute('href', READS_SETTINGS_URL);
    for (const gone of ['.art-pub-done-label', '#art-pub-url', '#art-pub-copy', '#art-fin-admin']) await expect(page.locator(`#art-pub-done ${gone}`)).toBeHidden();
    await expect(page.locator('#art-pub-done')).not.toContainText('非公開');
}
// 公開中の時の箱 (URL・［コピー］・管理画面の案内)
async function expectUsualBox(page) {
    await expect(page.locator('#art-pub-url')).toBeVisible();
    await expect(page.locator('#art-pub-url')).toHaveText(/^https:\/\/bookshelf\.asayake\.org\/hahero\/[^/]+\/$/);
    await expect(page.locator('#art-pub-copy')).toBeVisible();
    await expect(page.locator('#art-fin-admin')).toBeVisible();
    await expect(page.locator('#art-fin-admin')).toHaveText(ADMIN_NOTE);
    await expect(page.locator('#art-pub-done')).not.toContainText('非公開');
}

test.describe('非公開のままの記事を push した時の知らせ (イシュー#1086)', () => {
    test('① 行の⋯: 管理画面で非公開にした記事を push し直すと、注意の色の知らせを1回出す', async ({ page }) => {
        const hub = await setup(page);
        const a = await createArticle(page, hub, '記事A1086');
        await pushFromRow(page, hub, a);
        await expect(privateToasts(page)).toHaveCount(0);
        await makePrivate(page, hub, a);
        await clearToasts(page);
        await pushFromRow(page, hub, a); // 成功の知らせも出る
        await expect(page.locator('.toast.toast-warn', { hasText: PRIVATE_ONE })).toBeVisible();
        await expect(privateToasts(page)).toHaveCount(1);
    });

    test('② 「仕上げとpush」の面: 知らせを1回出し、箱に非公開のままの行と管理画面へのリンクを出す', async ({ page }) => {
        const hub = await setup(page);
        const a = await createArticle(page, hub, '記事B1086');
        await pushFromRow(page, hub, a);
        await makePrivate(page, hub, a);
        await clearToasts(page);
        await pushFromFace(page, hub, a);
        await expect(page.locator('#art-pub-title-text')).toHaveText('pushしました');
        await expect(page.locator('.toast.toast-warn', { hasText: PRIVATE_ONE })).toBeVisible();
        await expect(privateToasts(page)).toHaveCount(1);
        await expectPrivateBox(page);
    });

    test('③ まとめて push (2本・うち1本が非公開) は、終わりに1回、本数と非公開の記事の題だけを出す', async ({ page }) => {
        const hub = await setup(page);
        const a = await createArticle(page, hub, '記事C1086');
        const b = await createArticle(page, hub, '記事D1086');
        await pushFromRow(page, hub, a);
        await makePrivate(page, hub, a);
        await clearToasts(page);
        await page.click('#art-list-select');
        for (const id of [a, b]) await page.locator(`#art-list .pp-card[data-id="${id}"] .pp-card-art`).click();
        const before = (hub.publishes || []).length;
        await page.click('#art-bulk-publish');
        await waitForPushes(page, hub, before, 2);
        await expect(page.locator('.toast', { hasText: '2件をpushしました。' })).toBeVisible();
        const t = privateToasts(page);
        await expect(t).toHaveCount(1);
        await expect(t).toHaveClass(/toast-warn/);
        await expect(t).toContainText(`1件は${PRIVATE_ONE}`);
        await expect(t).toContainText('・記事C1086');
        await expect(t).not.toContainText('記事D1086');
    });

    test('④ 「push 時に自動で公開」を切っている人の初めての push でも、同じ知らせを出す', async ({ page }) => {
        const hub = await setup(page, { hub: { autoPublish: false } });
        const a = await createArticle(page, hub, '記事E1086');
        await pushFromRow(page, hub, a);
        await expect(page.locator('.toast.toast-warn', { hasText: PRIVATE_ONE })).toBeVisible();
        await expect(privateToasts(page)).toHaveCount(1);
    });

    test('⑤ 公開中に戻してから push すると、知らせは出ず、箱は元の形に戻る', async ({ page }) => {
        const hub = await setup(page);
        const a = await createArticle(page, hub, '記事F1086');
        await pushFromRow(page, hub, a);
        await makePrivate(page, hub, a);
        await clearToasts(page);
        await pushFromFace(page, hub, a);
        await page.locator('#art-fin-to-list').click();
        await expect(page.locator('#art-publish-modal')).toBeHidden();
        hub.articleStates = {}; // 管理画面で「公開する」を選んだ
        await clearToasts(page);
        await pushFromFace(page, hub, a);
        await expectUsualBox(page);
        await expect(privateToasts(page)).toHaveCount(0);
    });

    test('⑥ 公開待ち (名前が未設定) の時は、箱に URL を出さず理由と名前を入力する所を出す。名前が入って push すると元の箱に戻る (イシュー#1137)', async ({ page }) => {
        const hub = await setup(page, { hub: { pushGate: ['name'] } });
        const a = await createArticle(page, hub, '記事G1086');
        await pushFromFace(page, hub, a);
        await expect(page.locator('.toast', { hasText: '公開待ち' })).toHaveCount(1);
        await expectWaitingBox(page);
        await expect(privateToasts(page)).toHaveCount(0);
        await page.locator('#art-fin-to-list').click();
        await expect(page.locator('#art-publish-modal')).toBeHidden();
        hub.pushGate = []; // 管理画面で名前を入力した
        await clearToasts(page);
        await pushFromFace(page, hub, a);
        await expectUsualBox(page);
    });

    test('⑦ 前の形 (artFinish=0) のパネルでも、箱に非公開のままの行を出す', async ({ page }) => {
        const hub = await setup(page, { artFinish: '0' });
        const a = await createArticle(page, hub, '記事H1086');
        await pushFromRow(page, hub, a);
        await makePrivate(page, hub, a);
        await clearToasts(page);
        await pushFromFace(page, hub, a);
        await expect(page.locator('#art-publish-modal')).not.toHaveClass(/is-finish/);
        await expect(privateToasts(page)).toHaveCount(1);
        await expectPrivateBox(page);
    });
});
