// イシュー#966 step5: 自前 GitHub の push の道 (bookshelf.flag.pushGithub) と、ハブの管理画面の［編集］からの着地 (#/publish?pid=<publicId>)。
// GitHub は gate-github.js の模擬 (公開先のリポジトリは保存先と同じ模擬のリポジトリ・publish-independent-896 ④ と同じ作り)。
// 本物のアプリの道を通す (公開は一覧の行の ⋯・着地はアプリをその URL で開く)。
import { test, expect } from './helpers/test-base.js';
import { getArtEditingId, openArtPublishPanelReopen, runArtRenderPublishPanel } from './helpers/art-editor.js';
import { createMockGitHubForTest, seedGitHubDataForTest, seedGitHubLoginForTest, mockGitHubForTest, readGitHubFileForTest, putGitHubFilesForTest, waitForGitHubFileContainsForTest } from './helpers/gate-github.js';

const OLD_TOP = '<!doctype html><html><head><title>山田の本棚</title></head><body>前の一覧</body></html>';
const OLD_AVATAR = 'avatar-0123abcd.png';

async function setupGitHub(page, { pushGithub = true } = {}) {
    const gh = createMockGitHubForTest();
    seedGitHubDataForTest(gh);
    await seedGitHubLoginForTest(page, gh);
    await page.addInitScript(([owner, repo, push]) => {
        try {
            localStorage.setItem('bookshelf.flag.pubPerArticle', '1');
            localStorage.setItem('bookshelf.flag.pushGithub', push ? '1' : '0');
            const c = JSON.parse(localStorage.getItem('bookshelf_sync') || '{}');
            c.publish = { ...(c.publish || {}), target: 'github', owner, repo, branch: 'main' };
            localStorage.setItem('bookshelf_sync', JSON.stringify(c));
        } catch (_) { /* noop */ }
    }, [gh.owner, gh.repo, pushGithub]);
    await mockGitHubForTest(page, gh);
    return gh;
}

async function boot(page, hash = '') {
    // 同じ文書の hash だけの移動にしない (アプリを開き直す＝ハブのリンクから来た時と同じ)
    if (page.url() !== 'about:blank') await page.goto('about:blank');
    await page.goto(`index.html${hash}`);
    await page.waitForFunction(() => window.bookshelf && window.bookshelf.userData);
    await expect.poll(() => page.evaluate(() => !!(window.bookshelf && window.bookshelf.publishArticleStore))).toBe(true);
}

const createArticle = (page, title, text) => page.evaluate(async ([title, text]) => {
    const a = await window.bookshelf.publishArticleStore.create({ title, sourceShelfId: 'fixall001', blocks: [{ type: 'text', markdown: text }] });
    return a.id;
}, [title, text]);
const pidOf = (page, id) => page.evaluate((id) => window.bookshelf.publishArticleStore.get(id).publicId, id);

async function openList(page) {
    const m = page.locator('#publish-pages-modal');
    if (!(await m.evaluate((el) => el.classList.contains('show')))) await page.evaluate(() => window.bookshelf.openPublishPagesModal());
    await expect(m).toHaveClass(/show/);
}

async function pushRow(page, id) {
    await openList(page);
    await page.locator(`#art-list [data-id="${id}"] [data-act="more"]`).click();
    const item = page.locator('#art-row-menu [data-row-act="publish"]');
    await expect(item).toBeVisible();
    await item.click();
    const done = page.locator('.toast', { hasText: 'pushしました' });
    await expect.poll(async () => {
        if (await page.locator('.cfm-box').isVisible()) await page.click('.cfm-ok');
        return done.isVisible();
    }, { timeout: 20000 }).toBe(true);
}

const NOTICE = '前に置いた記事の一覧とアイコンを、公開先から消しました。';

test.describe('自前 GitHub の push の道 (イシュー#966)', () => {
    test('① push の commit に一覧とアイコンが無い・前に在った物は消える・知らせは1回だけ・記事の頁は v2 で名前が無い', async ({ page }) => {
        const gh = await setupGitHub(page);
        putGitHubFilesForTest(gh, { 'index.html': OLD_TOP, [OLD_AVATAR]: 'png' });
        await boot(page);
        // 知らせの回数を数える (アプリの toast を包む)
        await page.evaluate((n) => { const o = window.toast; window.__n966 = 0; window.toast = (m, opt) => { if (String(m).includes(n)) window.__n966++; return o(m, opt); }; }, NOTICE);
        const notices = () => page.evaluate(() => window.__n966);
        const a = await createArticle(page, '記事A966g', '本文A');
        const b = await createArticle(page, '記事B966g', '本文B');

        await pushRow(page, a);
        const pa = await pidOf(page, a);
        await expect.poll(() => readGitHubFileForTest(gh, `${pa}/index.html`)).not.toBeNull();
        expect(readGitHubFileForTest(gh, 'index.html')).toBeNull();
        expect(readGitHubFileForTest(gh, OLD_AVATAR)).toBeNull();
        expect(readGitHubFileForTest(gh, 'profile.json')).toBeNull();
        const html = readGitHubFileForTest(gh, `${pa}/index.html`);
        expect(html).toContain('<!--pp:v2-->');
        expect(html).toContain('本文A');
        expect(html).not.toContain('マイ本棚');
        expect(html).not.toContain('山田');
        await expect(page.locator('.toast', { hasText: NOTICE })).toBeVisible();
        await page.evaluate(() => document.querySelectorAll('.toast').forEach((t) => t.remove()));

        // 2本目: 一覧もアイコンも置かない・知らせは出ない
        await pushRow(page, b);
        const pb = await pidOf(page, b);
        await expect.poll(() => readGitHubFileForTest(gh, `${pb}/index.html`)).not.toBeNull();
        expect(readGitHubFileForTest(gh, 'index.html')).toBeNull();
        expect(await notices()).toBe(1);
        // 印は保存先の控え (published.json) に在る＝別の端末でも2回出さない
        await expect.poll(() => { const t = readGitHubFileForTest(gh, 'private/publish/published.json'); return t ? JSON.parse(t).ghTopRemovedAt > 0 : false; }).toBe(true);

        // 別の端末が前の一覧を置き直しても (今の道の端末)、印が在るので知らせない・消しはする
        putGitHubFilesForTest(gh, { 'index.html': OLD_TOP });
        await page.evaluate((id) => window.bookshelf.publishArticleStore.update(id, { blocks: [{ type: 'text', markdown: '本文A改' }] }), a);
        await pushRow(page, a);
        await expect.poll(() => readGitHubFileForTest(gh, 'index.html')).toBeNull();
        expect(await notices()).toBe(1);
    });

    test('①b 1本の push の公開パネルにも「そのまま公開されます」の1行 (step6)・今の道では出ない', async ({ page }) => {
        await setupGitHub(page);
        await boot(page);
        const a = await createArticle(page, '記事D966g', '本文D');
        await openList(page);
        await page.locator(`#art-list [data-id="${a}"] [data-act="edit"]`).click();
        await expect(page.locator('#art-edit-view')).toBeVisible();
        // 公開パネルを開く (ヘッダーの［push］・下の帯の［push］と同じ入口 _artOpenPublishPanel。どちらのボタンが見えるかは幅と状態で変わる)
        await openArtPublishPanelReopen(page);
        await expect(page.locator('#art-publish-modal')).toHaveClass(/show/, { timeout: 5000 });
        await expect(page.locator('#art-pub-go-label')).toHaveText('pushする');
        await expect(page.locator('#art-pub-push-note')).toHaveText('GitHub では、pushした記事がそのまま公開されます。');
        await expect(page.locator('#art-pub-push-note')).toBeVisible();
        // 切り替えを切ると今の道＝1行は出ない
        await page.evaluate(() => localStorage.setItem('bookshelf.flag.pushGithub', '0'));
        await runArtRenderPublishPanel(page);
        await expect(page.locator('#art-pub-push-note')).toBeHidden();
    });


    test('② 切り替えが切 (今の道) なら一覧を置き・前のアイコンも消さない', async ({ page }) => {
        const gh = await setupGitHub(page, { pushGithub: false });
        putGitHubFilesForTest(gh, { [OLD_AVATAR]: 'png' });
        await boot(page);
        const a = await createArticle(page, '記事C966g', '本文C');
        await openList(page);
        await page.locator(`#art-list [data-id="${a}"] [data-act="more"]`).click();
        await page.locator('#art-row-menu [data-row-act="publish"]').click();
        const done = page.locator('.toast', { hasText: '公開しました' });
        await expect.poll(async () => {
            if (await page.locator('.cfm-box').isVisible()) await page.click('.cfm-ok');
            return done.isVisible();
        }, { timeout: 20000 }).toBe(true);
        await expect.poll(() => readGitHubFileForTest(gh, 'index.html')).not.toBeNull();
        expect(readGitHubFileForTest(gh, OLD_AVATAR)).toBe('png');
        const pa = await pidOf(page, a);
        expect(readGitHubFileForTest(gh, `${pa}/index.html`)).not.toContain('<!--pp:v2-->');
    });
});

test.describe('ハブの［編集］からの着地 #/publish?pid= (イシュー#966)', () => {
    async function seedArticle(page, gh, title) {
        const id = await createArticle(page, title, '本文');
        const pid = await page.evaluate(async (id) => { await window.bookshelf.publishArticleStore.ensurePublicId(id); return window.bookshelf.publishArticleStore.get(id).publicId; }, id);
        await waitForGitHubFileContainsForTest(gh, 'private/publish/articles.json', pid, 30000);
        return { id, pid };
    }

    test('① 保存先あり: その記事の記事エディタが開く・#/publish/<id> も今どおり', async ({ page }) => {
        const gh = await setupGitHub(page);
        await boot(page);
        const { id, pid } = await seedArticle(page, gh, '着地の記事966');
        await boot(page, `#/publish?pid=${pid}`);
        await expect.poll(() => getArtEditingId(page)).toBe(id);
        await expect(page.locator('#publish-pages-modal')).toHaveClass(/show/);
        expect(await page.evaluate(() => window.location.hash)).toBe(`#/publish/${id}`);
        // 今の #/publish/<id> の直リンク
        await boot(page, `#/publish/${id}`);
        await expect.poll(() => getArtEditingId(page)).toBe(id);
    });

    test('② 無い publicId: 知らせと公開の一覧', async ({ page }) => {
        await setupGitHub(page);
        await boot(page, '#/publish?pid=zzzzzzzzzz');
        await expect(page.locator('.toast', { hasText: '記事が見つかりません。' })).toBeVisible();
        await expect(page.locator('#publish-pages-modal')).toHaveClass(/show/);
        expect(await getArtEditingId(page).then((v) => v || null)).toBeNull();
        expect(await page.evaluate(() => window.location.hash)).toBe('#/publish');
    });

    test('③ 保存先に未接続: 知らせと［保存先に接続］→接続して読み直すとその記事が開く', async ({ page }) => {
        // 先に保存先ありで記事を作る (保存先のリポジトリに記事が在る)
        const gh = await setupGitHub(page);
        await boot(page);
        const { id, pid } = await seedArticle(page, gh, '未接続の着地966');
        // この端末は未接続 (同期の設定を消す) で着く
        const saved = await page.evaluate(() => localStorage.getItem('bookshelf_sync'));
        await page.evaluate(() => localStorage.setItem('bookshelf_land966_saved', '1'));
        const ctx = page.context();
        const p2 = await ctx.newPage();
        await mockGitHubForTest(p2, gh);
        await p2.addInitScript(() => { if (!sessionStorage.getItem('__966_cleared')) { sessionStorage.setItem('__966_cleared', '1'); localStorage.removeItem('bookshelf_sync'); } });
        await p2.goto(`index.html#/publish?pid=${pid}`);
        await p2.waitForFunction(() => window.bookshelf && window.bookshelf.userData);
        const note = p2.locator('.toast', { hasText: '保存先に接続すると、この記事を開きます。' });
        await expect(note).toBeVisible();
        const btn = note.locator('.toast-action', { hasText: '保存先に接続' });
        await expect(btn).toBeVisible();
        await btn.click();
        await expect(p2.locator('#settings-modal')).toHaveClass(/show/);
        expect(await p2.evaluate(() => sessionStorage.getItem('bookshelf_land_pid'))).toBe(pid);
        // 接続した (保存先の設定が入った) 後の読み直し＝同じタブの次の起動で開く
        await p2.evaluate((s) => localStorage.setItem('bookshelf_sync', s), saved);
        await p2.goto('index.html');
        await p2.waitForFunction(() => window.bookshelf && window.bookshelf.userData);
        await expect.poll(() => getArtEditingId(p2), { timeout: 20000 }).toBe(id);
        expect(await p2.evaluate(() => sessionStorage.getItem('bookshelf_land_pid'))).toBeNull();
    });
});
