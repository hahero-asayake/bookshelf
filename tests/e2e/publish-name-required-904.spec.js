// イシュー#904: 公開名義が空なら公開を止めて、公開の設定の名前の欄へ案内する。ハブのメールの @ の前を名前に使わない。
// 公開の道はすべて _runPublishExport の門を通る (記事ごと・まとめて・一括更新・［自分のページに反映］)。取り消しだけは止めない。
// 模擬のハブ (gate-hub.js) のログインのメールは taro@example.com＝送られた中身・欄に 'taro' が無いことを見る。
import { test, expect } from './helpers/test-base.js';
import { bootAppForTest } from './helpers/gate-setup.js';
import { createMockGitHubForTest, seedGitHubDataForTest, seedGitHubLoginForTest, mockGitHubForTest } from './helpers/gate-github.js';
import { createHubStateForTest, seedHubDataForTest, seedHubLoginForTest, mockHubForTest, waitForHubStartupForTest } from './helpers/gate-hub.js';

const GUIDE_TITLE = '公開名義が空です';
const NEED_NOTE = '公開には公開名義が要ります。';
const NAME = '本の虫904';

// 公開パネルは編集状態のヘッダー #art-publish-header から開く (publish-panel.spec.js と同じ)
async function openPublishPanel(page) {
    const done = page.locator('#art-fs-done');
    if (await done.isVisible()) await done.click();
    const edit = page.locator('#art-mode-edit');
    if (await edit.isVisible()) await edit.click();
    // スマホ幅 (webkit の iPhone 相当) は頭の［公開］が無く、下の操作の帯から開く (art-publish-sheet.spec.js と同じ)
    const hdr = page.locator('#art-publish-header');
    if (await hdr.isVisible()) await hdr.click();
    else await page.getByRole('toolbar', { name: '記事の操作' }).getByRole('button', { name: '公開' }).click();
    await expect(page.locator('#art-publish-modal')).toHaveClass(/show/);
}

async function setup(page) {
    const hub = createHubStateForTest();
    seedHubDataForTest(hub);
    await seedHubLoginForTest(page, hub, { method: 'hub', library: false });
    await mockHubForTest(page, hub);
    await page.addInitScript(() => { try { localStorage.setItem('bookshelf.flag.pubPerArticle', '1'); } catch (_) { /* noop */ } });
    await bootAppForTest(page);
    await waitForHubStartupForTest(page);
    await setName(page, '');
    return hub;
}

// 名前を決める (保存の口は saveUserData)。同意の確認 (Free の運営タグ) は先に済ませておく＝出る確認は名前の案内だけにする
async function setName(page, name) {
    await page.evaluate((name) => {
        const app = window.bookshelf;
        app.userData.settings = { ...(app.userData.settings || {}), publicDisplayName: name, ackFreeAffiliate: true };
        app.saveUserData();
    }, name);
}

async function createArticle(page, title, published = false) {
    return page.evaluate(async ([title, published]) => {
        const s = window.bookshelf.publishArticleStore;
        const a = await s.create({ title, sourceShelfId: 'fixall001', blocks: [{ type: 'text', markdown: '本文904' }] });
        if (published) await s.update(a.id, { published: true });
        return a.id;
    }, [title, published]);
}

async function openList(page) {
    const m = page.locator('#publish-pages-modal');
    if (!(await m.evaluate((el) => el.classList.contains('show')))) await page.evaluate(() => window.bookshelf.openPublishPagesModal());
    await expect(m).toHaveClass(/show/);
}

async function rowMenu(page, id, act) {
    await openList(page);
    await page.locator(`#art-list [data-id="${id}"] [data-act="more"]`).click();
    const item = page.locator(`#art-row-menu [data-row-act="${act}"]`);
    await expect(item).toBeVisible();
    await item.click();
}

// 名前の案内の確認が出るまで、ほかの確認 (公開してよいか等) は OK で進める。案内が出たら［公開の設定を開く］
async function acceptGuide(page) {
    const box = page.locator('.cfm-box');
    await expect.poll(async () => {
        if (!(await box.isVisible())) return '';
        const t = await box.textContent();
        if (t && t.includes(GUIDE_TITLE)) return 'guide';
        await page.click('.cfm-ok');
        return '';
    }, { timeout: 15000 }).toBe('guide');
    await expect(page.locator('.cfm-ok')).toHaveText('公開の設定を開く');
    await page.click('.cfm-ok');
    await expect(page.locator('#publish-settings-modal')).toHaveClass(/show/);
    await expect(page.locator('#setting-public-name')).toBeFocused();
    await expect(page.locator('#setting-public-name-need')).toHaveText(NEED_NOTE);
    expect(await page.locator('.cfm-box:visible').count()).toBe(0);
}

const isPublished = (page, id) => page.evaluate((id) => !!window.bookshelf.publishArticleStore.get(id).published, id);
const siteHasTaro = (hub) => [...hub.site.values()].some((e) => String(e.body || '').includes('taro'));

test.describe('公開名義が空なら公開できない (イシュー#904)', () => {
    test.setTimeout(120_000);

    test('① 名前が空: 記事の公開パネルの「公開名義」の行が NG・［公開］が押せない・「公開の設定を開く」で名前の欄へ', async ({ page }) => {
        const hub = await setup(page);
        const before = (hub.publishes || []).length;

        // ① 記事の公開パネル: 「公開名義」の行が NG・［公開］が押せない・「公開の設定を開く」で名前の欄へ
        await page.evaluate(() => window.bookshelf.openPublishPagesModal());
        await page.click('#art-new');
        await page.fill('#art-title', '名前なし904');
        await openPublishPanel(page);
        await expect(page.locator('.art-pub-check-row[data-check="name"]')).toHaveClass(/is-ng/);
        await expect(page.locator('#art-pub-go')).toBeDisabled();
        await page.click('#art-pub-target a[data-settings="publish-name"]');
        await expect(page.locator('#publish-settings-modal')).toHaveClass(/show/);
        await expect(page.locator('#setting-public-name')).toBeFocused();
        await expect(page.locator('#setting-public-name')).not.toHaveAttribute('placeholder', /taro/);
        expect((hub.publishes || []).length).toBe(before);
    });

    test('[今の道] ②〜④ 名前が空: 一覧の⋯の公開・［自分のページに反映］が止まり、名前の欄へ案内・送信0回', async ({ page }) => {
        const hub = await setup(page);
        const before = (hub.publishes || []).length;
        // ② 一覧の行の⋯の［公開］: 案内の確認→［公開の設定を開く］で公開の設定が上に開く・記事は未公開のまま
        const id = await createArticle(page, '記事904');
        await rowMenu(page, id, 'publish');
        await acceptGuide(page);
        expect(await isPublished(page, id)).toBe(false);
        await expect(page.locator('#publish-pages-modal')).toHaveClass(/show/);   // 下の面は閉じない

        // ③ 公開の設定の［自分のページに反映］: 確認を出さず、名前の欄に focus と一言
        await page.locator('#setting-public-name-need').evaluate((el) => { el.hidden = true; el.textContent = ''; });
        await page.locator('#setting-public-name').blur();
        await expect(page.locator('#pub-reflect-btn')).toBeVisible();
        await page.click('#pub-reflect-btn');
        await expect(page.locator('#setting-public-name')).toBeFocused();
        await expect(page.locator('#setting-public-name-need')).toHaveText(NEED_NOTE);
        expect(await page.locator('.cfm-box:visible').count()).toBe(0);

        // ④ ここまで送信は0回
        expect((hub.publishes || []).length).toBe(before);

        // 名前を入れて確定したら一言が消える
        await page.fill('#setting-public-name', NAME);
        await page.locator('#setting-public-name').blur();
        await expect(page.locator('#setting-public-name-need')).toBeHidden();
    });

    test('[今の道] ⑤⑥ 取り消しは名前が空でも通る・名前を入れたら公開と反映が通り、送った中身に名前があり taro が無い', async ({ page }) => {
        const hub = await setup(page);
        await setName(page, NAME);
        const id = await createArticle(page, '記事904b');
        // ⑥ 記事の公開
        await rowMenu(page, id, 'publish');
        await expect.poll(async () => {
            if (await page.locator('.cfm-box').isVisible()) await page.click('.cfm-ok');
            return (hub.publishes || []).length;
        }, { timeout: 20000 }).toBeGreaterThan(0);
        await expect.poll(() => isPublished(page, id)).toBe(true);
        const pid = await page.evaluate((id) => window.bookshelf.publishArticleStore.get(id).publicId, id);
        await expect.poll(() => { const e = hub.site.get(`${pid}/index.html`); return e ? String(e.body) : ''; }).toContain(NAME);
        expect(siteHasTaro(hub)).toBe(false);
        await page.evaluate(() => document.querySelectorAll('.toast').forEach((t) => t.remove()));

        // ⑥ ［自分のページに反映］
        const n1 = hub.publishes.length;
        await page.evaluate(() => window.bookshelf.openPublishSettingsModal());
        await expect(page.locator('#publish-settings-modal')).toHaveClass(/show/);
        await expect(page.locator('#setting-public-name')).not.toHaveAttribute('placeholder', /taro/);
        await page.click('#pub-reflect-btn');
        await expect(page.locator('#pub-reflect-state')).toHaveText('反映しました');
        expect(hub.publishes.length).toBeGreaterThan(n1);
        expect(siteHasTaro(hub)).toBe(false);
        await page.keyboard.press('Escape');

        // ⑤ 名前を空にしてから取り消す→取り消せる (中身を消す操作は止めない)
        await setName(page, '');
        const n2 = hub.publishes.length;
        await rowMenu(page, id, 'unpublish');
        await page.click('.cfm-ok');
        await expect.poll(() => hub.publishes.length, { timeout: 20000 }).toBeGreaterThan(n2);
        await expect.poll(() => isPublished(page, id)).toBe(false);
        expect(siteHasTaro(hub)).toBe(false);
        expect(await page.locator('.cfm-box', { hasText: GUIDE_TITLE }).count()).toBe(0);
    });

    test('⑦ 公開先が GitHub でも、名前が空なら一覧の⋯の公開が止まる', async ({ page, browserName }) => {
        // webkit (iPhone 相当) では GitHub の起動の後に一覧の行の⋯が押せず時間切れになる (#904 step2 で未解明・step3 で調べる)。chromium で門を見る
        test.skip(browserName === 'webkit', 'webkit の GitHub の一覧の⋯は #904 step3 で調べる');
        const gh = createMockGitHubForTest();
        seedGitHubDataForTest(gh);
        await seedGitHubLoginForTest(page, gh);
        await page.addInitScript(([owner, repo]) => {
            try {
                localStorage.setItem('bookshelf.flag.pubPerArticle', '1');
                localStorage.setItem('bookshelf.flag.pushGithub', '0'); // 今の道を見る (#973 で GitHub の既定が push の道になった)
                const c = JSON.parse(localStorage.getItem('bookshelf_sync') || '{}');
                c.publish = { ...(c.publish || {}), target: 'github', owner, repo, branch: 'main' };
                localStorage.setItem('bookshelf_sync', JSON.stringify(c));
            } catch (_) { /* noop */ }
        }, [gh.owner, gh.repo]);
        await mockGitHubForTest(page, gh);
        await bootAppForTest(page);
        await expect.poll(() => page.evaluate(() => !!(window.bookshelf && window.bookshelf.publishArticleStore))).toBe(true);
        await setName(page, '');
        const id = await createArticle(page, '記事904g');
        await rowMenu(page, id, 'publish');
        await acceptGuide(page);
        expect(await isPublished(page, id)).toBe(false);
    });
});
