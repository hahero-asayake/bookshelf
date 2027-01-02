// イシュー#1065: 広告の行と1枚の字は、実際に push された記事の姿と同じ事を言う (ハブの模擬へ本当に push して、出た HTML を読む)。
// Plus でアソシエイト ID が未登録・広告を選んでいない記事は、リンクが /go を通り「広告」が出る＝「付けない」とは言わない。
import { test, expect } from './helpers/test-base.js';
import { enterArtEdit, getArtDraft, openArtAdChoice } from './helpers/art-editor.js';
import { bootAppForTest } from './helpers/gate-setup.js';
import { waitForHubStartupForTest, createHubStateForTest, resetHubStateForTest, plusStateForTest, seedHubDataForTest, seedHubLoginForTest, mockHubForTest } from './helpers/gate-hub.js';

const ARTICLES_PATH = 'private/publish/articles.json';
const BASE = Date.UTC(2026, 10, 1, 0, 0, 0);

async function boot(page, { finish = true } = {}) {
    const hub = createHubStateForTest();
    resetHubStateForTest(hub, { ...plusStateForTest('monthly') });
    seedHubDataForTest(hub);
    const asin = JSON.parse(hub.files.get('private/library.json').content).books[0].asin;
    hub.seq += 1;
    hub.files.set(ARTICLES_PATH, { content: JSON.stringify({ articles: [{
        id: 'a1', slug: 'a1', publicId: null, title: '星屑の観測所を読んで', tags: ['読書'],
        blocks: [{ id: 'b1', type: 'book', asin, show: { shortMemo: true, rating: true } }],
        theme: { layout: 'book-a-shelf-a', color: 'gold-white' }, sourceShelfId: null,
        published: false, createdAt: BASE, updatedAt: BASE, lastBuiltAt: null,
    }] }), etag: `"v${hub.seq}"` });
    if (!finish) await page.addInitScript(() => localStorage.setItem('bookshelf.flag.artFinish', '0'));
    await seedHubLoginForTest(page, hub, { method: 'hub', library: false });
    await mockHubForTest(page, hub);
    await bootAppForTest(page);
    await waitForHubStartupForTest(page);
    await page.evaluate(() => window.bookshelf.openPublishPagesModal());
    await page.locator('#art-list .pp-card[data-id="a1"] .pp-card-art').click();
    await expect(page.locator('#art-edit-view')).toBeVisible();
    await enterArtEdit(page); // 前の形は閲覧の状態で開く
    await page.locator('#art-publish-header').click();
    await expect(page.locator('#art-publish-modal')).toHaveClass(/show/);
    return hub;
}
// push した記事の HTML (模擬のハブに届いた物)
const pushedHtml = (hub) => {
    const hit = [...hub.site.entries()].find(([p]) => /\/index\.html$/.test(p));
    return hit ? Buffer.from(hit[1].body).toString('utf-8') : '';
};
async function push(page, hub) {
    await page.locator('#art-pub-go').click();
    await expect.poll(() => pushedHtml(hub), { timeout: 15000 }).toContain('星屑の観測所を読んで');
    return pushedHtml(hub);
}
const AD = 'class="pub-ad-top"';

for (const vp of [{ name: 'PC 1280', width: 1280, height: 800 }, { name: 'スマホ 390', width: 390, height: 844 }]) {
    test.describe(`広告の行と push した記事 (イシュー#1065・${vp.name})`, () => {
        test.use({ viewport: { width: vp.width, height: vp.height } });

        test('Plus・ID 未登録・選んでいない: 行と1枚は「広告」が出ると言い、出る姿も push した記事も「広告」が出る', async ({ page }) => {
            const hub = await boot(page);
            const val = page.locator('#art-fin-ad-val');
            await expect(val).toHaveText('ID は未登録（「広告」の表示あり）');
            expect(await val.evaluate((e) => e.scrollWidth - e.clientWidth)).toBeLessThanOrEqual(0);
            await expect(page.frameLocator('#art-fin-frame').locator('.pub-ad-top')).toHaveCount(1);
            await openArtAdChoice(page);
            await expect(page.locator('#art-pub-ad input[name="art-pub-adtag"]:checked')).toHaveCount(0);
            await expect(page.locator('#art-pub-ad-note')).toHaveText('ID が未登録でも、Amazon のリンクがあれば「広告」ラベルが出ます。');
            await page.locator('#art-ad-sheet-done').click();
            const html = await push(page, hub);
            expect(html).toContain('/go/');
            expect(html).toContain(AD);
        });

        test('Plus・ID 未登録で「付けない」を選ぶ: 行・出る姿・push した記事のどれにも「広告」が無い', async ({ page }) => {
            const hub = await boot(page);
            await openArtAdChoice(page);
            await page.locator('#art-pub-ad-off').check(); // ID が未登録の時は、丸でなくチェック1つ (イシュー#1210)
            await expect(page.locator('#art-pub-ad-note')).toHaveText('アソシエイト ID を付けないため、「広告」ラベルは出ません。');
            expect((await getArtDraft(page)).adTag).toBe('none');
            await page.locator('#art-ad-sheet-done').click();
            await expect(page.locator('#art-fin-ad-val')).toHaveText('付けない');
            await expect(page.frameLocator('#art-fin-frame').locator('.pub-ad-top')).toHaveCount(0);
            const html = await push(page, hub);
            expect(html).not.toContain('/go/');
            expect(html).not.toContain(AD);
        });
    });
}

test('前の形 (切り替え 0) の広告の節も、同じ字になる', async ({ page }) => {
    await boot(page, { finish: false });
    await expect(page.locator('#art-pub-ad input[name="art-pub-adtag"]:checked')).toHaveCount(0);
    await expect(page.locator('#art-pub-ad-note')).toHaveText('ID が未登録でも、Amazon のリンクがあれば「広告」ラベルが出ます。');
});
