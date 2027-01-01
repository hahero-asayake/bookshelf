// イシュー#966 step4: push の道では、名前・プロフィール・配色・反映と未反映の印を出さず、
// 管理画面への入口を出す。タグの欄は公開パネルに在る (#1022)。送る中身は記事の頁 (v2 の印の形) と og.png だけ。
import { test, expect } from './helpers/test-base.js';
import { bootAppForTest } from './helpers/gate-setup.js';
import { openPublishPanelOfNewArticle, openPublishTargetEdit } from './helpers/art-editor.js';
import { createHubStateForTest, seedHubDataForTest, seedHubLoginForTest, mockHubForTest, waitForHubStartupForTest, plusStateForTest, READS_ADMIN_URL } from './helpers/gate-hub.js';

// username=null: URL の名前が未設定 (bookshelfBase が null)。publicName=false: 管理画面の名前とアプリの公開名義が未設定
async function setup(page, { plus = false, username = 'hahero', publicName = true, hubName = publicName ? 'テスト太郎' : '' } = {}) {
    const hub = createHubStateForTest({ username, name: hubName || '' });
    if (hubName === null) await page.route('https://mockhub.test/me/settings', (route) => route.fulfill({ status: 500, json: {} })); // 名前を読めない
    seedHubDataForTest(hub);
    if (!publicName) hub.files.set('private/settings.json', { content: '{}', etag: '"noname"' });
    // タグの欄 (#publish-affiliate) は Plus か GitHub の時に出る＝欄が残る事は Plus で見る
    if (plus) Object.assign(hub, plusStateForTest('monthly'));
    await seedHubLoginForTest(page, hub, { method: 'hub', library: false });
    await mockHubForTest(page, hub);
    await bootAppForTest(page);
    await waitForHubStartupForTest(page);
    return hub;
}

async function createArticle(page, title) {
    return page.evaluate(async (title) => {
        const a = await window.bookshelf.publishArticleStore.create({ title, sourceShelfId: 'fixall001', blocks: [{ type: 'text', markdown: '本文' }] });
        return a.id;
    }, title);
}

// 人の操作で送る: 一覧のカードの ⋯ → 公開 (push)。確かめの箱が出たら押し、送った回数が増えるのを待つ
async function sendFromRow(page, hub, id) {
    const m = page.locator('#publish-pages-modal');
    if (!(await m.evaluate((el) => el.classList.contains('show')))) await page.evaluate(() => window.bookshelf.openPublishPagesModal());
    await expect(m).toHaveClass(/show/);
    const before = (hub.publishes || []).length;
    await page.locator(`#art-list .pp-card[data-id="${id}"] [data-act="more"]`).click();
    await page.locator('#art-row-menu [data-row-act="publish"]').click();
    await expect.poll(async () => {
        if (await page.locator('.cfm-box').isVisible()) await page.click('.cfm-ok');
        return (hub.publishes || []).length;
    }).toBeGreaterThan(before);
    return hub.publishes[hub.publishes.length - 1];
}

const REMOVED = ['#setting-public-name', '#pub-profile', '#pub-reflect-bar', '#pub-profile-pending', '#art-site-theme'];

test.describe('管理画面への入口と送る中身 (push の道・イシュー#966)', () => {
    test('① push の道: 名前・プロフィール・配色・反映・未反映の印は出ず、一覧の「送り先の設定」に管理画面の入口・公開パネルにタグの欄が出る', async ({ page }) => {
        await setup(page, { plus: true });
        await page.evaluate(() => window.bookshelf.openPublishPagesModal());
        await page.locator('#art-dest-open').click(); // #1065: 管理画面の口は「送り先の設定」の中
        await expect(page.locator('#art-head-admin')).toBeVisible();
        await expect(page.locator('#art-head-admin')).toHaveAttribute('href', READS_ADMIN_URL);
        await page.keyboard.press('Escape');
        await openPublishPanelOfNewArticle(page);
        for (const sel of REMOVED) await expect(page.locator(sel), sel).toHaveCount(0);
        await openPublishTargetEdit(page);
        await expect(page.locator('#setting-affiliate-id')).toBeVisible();
    });

    test('② push の道で push: 送るのは記事の頁 (v2 の印) と og.png だけ＝一覧 index.html・profile.json・アイコンは送らない', async ({ page }) => {
        const hub = await setup(page);
        const id = await createArticle(page, '記事V2');
        await page.evaluate(() => window.bookshelf.openPublishPagesModal());
        await expect.poll(() => page.evaluate(() => document.documentElement.hasAttribute('data-art-push'))).toBe(true);
        const sent = await sendFromRow(page, hub, id);
        expect(sent.files.filter((p) => p === 'index.html')).toHaveLength(0);
        expect(sent.files.filter((p) => p === 'profile.json')).toHaveLength(0);
        expect(sent.files.filter((p) => /^avatar-.*\.png$/.test(p))).toHaveLength(0);
        expect(sent.hasProfile).toBe(false);
        const pages = sent.files.filter((p) => /^[A-Za-z0-9_-]+\/index\.html$/.test(p));
        expect(pages).toHaveLength(1);
        const html = hub.site.get(pages[0]).body.toString('utf-8');
        expect(html).toContain('<!--pp:v2-->');
        expect(html).toContain('<!--pp:name--><!--/pp:name-->');
    });

    test('②b push の道は公開名義が空でも止めない (名前はハブの管理画面が正本・門はハブが見る・step6)', async ({ page }) => {
        const hub = await setup(page);
        await page.evaluate(() => { delete window.bookshelf.userData.settings.publicDisplayName; });
        expect(await page.evaluate(() => PublicProfile.publishName(window.bookshelf.userData.settings))).toBe('');
        const id = await createArticle(page, '記事名なし');
        await page.evaluate(() => window.bookshelf.openPublishPagesModal());
        await expect.poll(() => page.evaluate(() => document.documentElement.hasAttribute('data-art-push'))).toBe(true);
        const sent = await sendFromRow(page, hub, id);
        expect(sent.files.some((p) => /^[A-Za-z0-9_-]+\/index\.html$/.test(p))).toBe(true);
        await expect(page.locator('.cfm-title', { hasText: '公開名義が空です' })).toHaveCount(0);
    });
});

// イシュー#1058: 管理画面は読む場のホストに在り、API のホストには無い (404)。URL の名前が未設定だと bookshelfBase は null＝
// 名前を決めに行く人の入口が、消えたり別のホストを指したりしない事を、入口ごとに見る。
test.describe('名前が未設定でも、入口は読む場の管理画面を指す (送り先は Asayake Reads・イシュー#1058)', () => {
    test('URL の名前が未設定: 一覧の「送り先の設定」の「管理画面を開く」', async ({ page }) => {
        await setup(page, { username: null });
        await page.evaluate(() => window.bookshelf.openPublishPagesModal());
        await page.locator('#art-dest-open').click(); // #1065: 管理画面の口は「送り先の設定」の中
        await expect(page.locator('#art-head-admin')).toBeVisible();
        await expect(page.locator('#art-head-admin')).toHaveAttribute('href', READS_ADMIN_URL);
    });

    test('URL の名前が未設定: push 済みの記事の行の ⋯「管理画面で開く」', async ({ page }) => {
        await setup(page, { username: null });
        const id = await createArticle(page, '名前の無い人の記事');
        // #1065: この口は push 済みの記事だけに出る＝push の印 (publicId・lastBuiltAt) を入れる
        await page.evaluate(async (i) => { const st = window.bookshelf.publishArticleStore; await st.ensurePublicId(i); await st.update(i, { published: true, lastBuiltAt: Date.now() + 1000 }); }, id);
        await page.evaluate(() => window.bookshelf.openPublishPagesModal());
        await page.locator(`#art-list .pp-card[data-id="${id}"] [data-act="more"]`).click();
        const admin = page.locator('#art-row-menu [data-row-act="admin"]');
        await expect(admin).toBeVisible();
        await expect(admin).toHaveAttribute('href', READS_ADMIN_URL);
    });

    // 格子を切った端末 (bookshelf.flag.artListTools='0') では、⋯ でなく一覧の上のボタン (#art-admin-open) が入口になる
    test('URL の名前が未設定: 格子を切った一覧の上の「管理画面を開く」', async ({ page }) => {
        await page.addInitScript(() => localStorage.setItem('bookshelf.flag.artListTools', '0'));
        await setup(page, { username: null });
        await page.evaluate(() => window.bookshelf.openPublishPagesModal());
        await expect(page.locator('#art-admin-open')).toBeVisible();
        await expect(page.locator('#art-admin-open')).toHaveAttribute('href', READS_ADMIN_URL);
    });

    for (const { name, opts, row, line } of [
        { name: 'URL の名前が未設定・公開名義は在る', opts: { username: null }, row: 'Asayake Reads（テスト太郎）', line: 'テスト太郎' },
        { name: 'アプリの公開名義と、管理画面の名前が違う (管理画面の名前を出す・イシュー#1137)', opts: { hubName: '朝焼けの人' }, row: 'Asayake Reads（朝焼けの人）', line: '朝焼けの人' },
        { name: '管理画面の名前を読めない (イシュー#1137)', opts: { hubName: null }, row: 'Asayake Reads（名前は管理画面で確認）', line: '名前は管理画面で確認' },
        { name: 'URL の名前は在る・公開名義が未設定', opts: { publicName: false }, row: 'Asayake Reads（名前は未設定）', line: '名前は未設定' },
        { name: 'どちらも未設定', opts: { username: null, publicName: false }, row: 'Asayake Reads（名前は未設定）', line: '名前は未設定' },
    ]) {
        test(`「仕上げとpush」の送り先の行と「送り先の設定」の名前・管理画面の入口: ${name}`, async ({ page }) => {
            await setup(page, opts);
            await openPublishPanelOfNewArticle(page);
            // #1065: 名前は送り先の行の今の値に出て、管理画面の入口は押して開く「送り先の設定」の中
            await expect(page.locator('#art-pub-target-change .art-tag-row-val')).toHaveText(row);
            await openPublishTargetEdit(page);
            await expect(page.locator('#art-target-name')).toHaveText(line);
            const admin = page.locator('#art-head-admin');
            await expect(admin).toBeVisible();
            await expect(admin).toContainText('管理画面を開く');
            await expect(admin).toHaveAttribute('href', READS_ADMIN_URL);
        });
    }
});
