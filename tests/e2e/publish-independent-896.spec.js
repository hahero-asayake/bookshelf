// イシュー#896: 記事は1本ずつ独立して公開し、書いた人の部分 (名前・自己紹介・アイコン) は部品 profile.json で配る時に差し込む。
// 切り替え bookshelf.flag.pubPerArticle が入 (既定) の道を、ハブの模擬 (gate-hub.js: deletes・GET /publish/file・
// 配る時に helpers/mock-author-part.js の applyAuthorPart を通す) で通す。今の道 ('0') の期待は publish-profile.spec.js 等が守る。
import { test, expect } from './helpers/test-base.js';
import { bootAppForTest } from './helpers/gate-setup.js';
import { createMockGitHubForTest, seedGitHubDataForTest, seedGitHubLoginForTest, mockGitHubForTest, readGitHubFileForTest } from './helpers/gate-github.js';
import { createHubStateForTest, seedHubDataForTest, seedHubLoginForTest, mockHubForTest, waitForHubStartupForTest, HUB_BASE, failHubWritesForTest } from './helpers/gate-hub.js';

async function setup(page) {
    const hub = createHubStateForTest();
    seedHubDataForTest(hub);
    await seedHubLoginForTest(page, hub, { method: 'hub', library: false });
    await mockHubForTest(page, hub);
    await page.addInitScript(() => { try { localStorage.setItem('bookshelf.flag.pubPerArticle', '1'); } catch (_) { /* noop */ } });
    await bootAppForTest(page);
    await waitForHubStartupForTest(page);
    return hub;
}

async function createArticle(page, title, text) {
    return page.evaluate(async ([title, text]) => {
        const a = await window.bookshelf.publishArticleStore.create({
            title, sourceShelfId: 'fixall001', blocks: [{ type: 'text', markdown: text }]
        });
        return a.id;
    }, [title, text]);
}

// 公開・取り消しは公開の一覧の格子のカードの ⋯ (#art-row-menu) から押す (人の操作と同じ道・#785)。同意などの確かめの箱が出たら押す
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

async function publish(page, hub, id) {
    const before = (hub.publishes || []).length;
    await rowMenu(page, id, 'publish');
    await expect.poll(async () => {
        if (await page.locator('.cfm-box').isVisible()) await page.click('.cfm-ok');
        return (hub.publishes || []).length;
    }).toBeGreaterThan(before);
    await expect(page.locator('.toast', { hasText: '公開しました' })).toBeVisible();
    await page.evaluate(() => document.querySelectorAll('.toast').forEach((t) => t.remove()));
    return hub.publishes[hub.publishes.length - 1];
}

async function unpublish(page, id) {
    await rowMenu(page, id, 'unpublish');
    await page.click('.cfm-ok');
}

async function makePng(page, w, h) {
    const b64 = await page.evaluate(([w, h]) => {
        const c = document.createElement('canvas'); c.width = w; c.height = h;
        const x = c.getContext('2d');
        x.fillStyle = '#00aa00'; x.fillRect(0, 0, w, h);
        return c.toDataURL('image/png').split(',')[1];
    }, [w, h]);
    return Buffer.from(b64, 'base64');
}

const pidOf = (page, id) => page.evaluate((id) => window.bookshelf.publishArticleStore.get(id).publicId, id);
const siteText = (hub, path) => { const e = hub.site.get(path); return e ? e.body.toString('utf-8') : null; };

test.describe('記事ごとの公開 (イシュー#896)', () => {
    test('① A・B を公開→B を書き直して保存だけ→A を公開: B のページは前とバイト一致・B は未反映のまま・一覧の B は前の題', async ({ page }) => {
        const hub = await setup(page);
        const a = await createArticle(page, '記事A896', '本文A');
        const b = await createArticle(page, '記事B896', '本文B');
        await publish(page, hub, a);
        await publish(page, hub, b);
        const pa = await pidOf(page, a);
        const pb = await pidOf(page, b);
        const bBefore = siteText(hub, `${pb}/index.html`);
        expect(bBefore).toContain('本文B');

        await page.evaluate((id) => window.bookshelf.publishArticleStore.update(id, { title: '記事B896改', blocks: [{ type: 'text', markdown: '本文B改' }] }), b);
        const last = await publish(page, hub, a);
        expect(last.files.filter((f) => f.startsWith(`${pb}/`))).toEqual([]);
        expect(last.files).toContain(`${pa}/index.html`);
        expect(last.deleteMissing).toBe(false);
        expect(siteText(hub, `${pb}/index.html`)).toBe(bBefore);
        const index = siteText(hub, 'index.html');
        expect(index).toContain('記事B896');
        expect(index).not.toContain('記事B896改');
        // B は「公開中・未反映の変更あり」のまま (lastBuiltAt が更新日時より前)
        const st = await page.evaluate((id) => { const x = window.bookshelf.publishArticleStore.get(id); return { pub: x.published, stale: (x.updatedAt || 0) > (x.lastBuiltAt || 0) }; }, b);
        expect(st).toEqual({ pub: true, stale: true });
    });

    test('[今の道] ② 名前・自己紹介・アイコンを変えて反映: 記事のファイルを送らず、記事のページは前とバイト一致・配った A/B のページに新しい名前・自己紹介・アイコン・件数', async ({ page }) => {
        const hub = await setup(page);
        const a = await createArticle(page, '記事A896r', '本文A');
        const b = await createArticle(page, '記事B896r', '本文B');
        await publish(page, hub, a);
        await publish(page, hub, b);
        const pa = await pidOf(page, a);
        const pb = await pidOf(page, b);
        const bBefore = siteText(hub, `${pb}/index.html`);
        const aBefore = siteText(hub, `${pa}/index.html`);
        const before = hub.publishes.length;
        // 名前・自己紹介・アイコンを公開の設定で変える (人の操作)
        await page.evaluate(() => window.bookshelf.openPublishSettingsModal());
        await expect(page.locator('#publish-settings-modal')).toHaveClass(/show/);
        await page.fill('#setting-public-name', '新しい名前896');
        await page.locator('#setting-public-name').blur();
        await page.fill('#pub-profile-bio', '新しい自己紹介896');
        await page.locator('#pub-profile-bio').blur();
        const chooser = page.waitForEvent('filechooser');
        const circle = page.locator('#pub-look-circle');
        if (await circle.isVisible()) await circle.click(); else await page.click('#pub-avatar-pick');
        await (await chooser).setFiles({ name: 'a.png', mimeType: 'image/png', buffer: await makePng(page, 256, 256) });
        await expect.poll(() => hub.files.has('private/publish/avatar.json')).toBe(true);
        await expect(page.locator('#pub-reflect-btn')).toBeVisible();
        await page.click('#pub-reflect-btn');
        await expect(page.locator('#pub-reflect-state')).toHaveText('反映しました');
        expect(hub.publishes.length).toBe(before + 1);
        const last = hub.publishes[hub.publishes.length - 1];
        expect(last.files.filter((f) => /^[^/]+\//.test(f))).toEqual([]);
        expect(last.files).toContain('profile.json');
        expect(siteText(hub, `${pa}/index.html`)).toBe(aBefore);
        // 配る時に部品が差し込まれる
        const served = await page.evaluate(async (u) => (await fetch(u)).text(), `${HUB_BASE}/public/${hub.siteId}/${pa}/index.html`);
        expect(served).toContain('新しい自己紹介896');
        expect(served).toContain('新しい名前896 の本棚（記事 2件）を見る');
        expect(served).toMatch(/src="\.\.\/avatar-[0-9a-f]{8}\.png"/);
        expect(served).not.toBe(aBefore);
        // B のページも同じ部品で配られる (件数は2件)
        const servedB = await page.evaluate(async (u) => (await fetch(u)).text(), `${HUB_BASE}/public/${hub.siteId}/${pb}/index.html`);
        expect(servedB).toContain('新しい名前896 の本棚（記事 2件）を見る');
        expect(siteText(hub, `${pb}/index.html`)).toBe(bBefore);
    });

    test('[今の道] ③ A を取り消す: A のファイルが消え B は一致', async ({ page }) => {
        const hub = await setup(page);
        const a = await createArticle(page, '記事A896u', '本文A');
        const b = await createArticle(page, '記事B896u', '本文B');
        await publish(page, hub, a);
        await publish(page, hub, b);
        const pa = await pidOf(page, a);
        const pb = await pidOf(page, b);
        const bBefore = siteText(hub, `${pb}/index.html`);
        const before = hub.publishes.length;
        await unpublish(page, a);
        await expect.poll(() => hub.publishes.length).toBeGreaterThan(before);
        const last = hub.publishes[hub.publishes.length - 1];
        expect(last.deletes).toEqual([pa]);
        expect([...hub.site.keys()].filter((p) => p.startsWith(`${pa}/`))).toEqual([]);
        expect(siteText(hub, `${pb}/index.html`)).toBe(bBefore);
        expect(siteText(hub, 'index.html')).not.toContain('記事A896u');
    });

    // ②の決め (#896 step4): まとめて公開の未公開の分は1件ずつ出す。1件あたりハブへの書き込みは5回 (記事の印2・/publish・lastBuiltAt・控え)
    // ＝WRITE_LIMITER (60回/60秒/キー) には未公開を12本ほど選ぶと当たり得る。当たった時 (429) は止めて、どこで止まったかを知らせる
    test('④' + "' まとめて公開の途中で書き込みの上限 (429) に当たると止まり、何件出せてどこで止まったかを知らせる・選んだまま", async ({ page }) => {
        const hub = await setup(page);
        const ids = [];
        for (let i = 0; i < 3; i++) ids.push(await createArticle(page, `記事L896-${i}`, `本文${i}`));
        await openList(page);
        await page.locator('#art-list-select').click();
        for (const id of ids) await page.locator(`#art-list .pp-card[data-id="${id}"] .pp-card-art`).click();
        await expect(page.locator('#art-bulk-count')).toHaveText('3本を選択中');
        failHubWritesForTest(hub, undefined, { status: 429 });
        await page.click('#art-bulk-publish');
        // 確かめの箱 (まとめて公開・無料プランの同意) を押し進める
        const stop = page.locator('.toast', { hasText: '3件中0件を公開し、' });
        await expect.poll(async () => {
            if (await page.locator('.cfm-box').isVisible()) await page.click('.cfm-ok');
            return stop.isVisible();
        }).toBe(true);
        await expect(page.locator('.toast', { hasText: '（残りは選んだまま）。' })).toBeVisible();
        expect((hub.publishes || []).length).toBe(0);
        await expect(page.locator('#art-bulk-count')).toHaveText('3本を選択中');
    });

    // ④ GitHub の公開先 (gate-github.js の模擬・公開先のリポジトリは保存先と同じ模擬のリポジトリ)。A の公開で B のページと一覧の B の題が変わらない
    test('④ GitHub: A・B を公開→B を書き直して保存だけ→A を公開: B のページは前と一致・一覧の B は前の題', async ({ page }) => {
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
        const a = await createArticle(page, '記事A896g', '本文A');
        const b = await createArticle(page, '記事B896g', '本文B');
        const pubOnGitHub = async (id) => {
            await rowMenu(page, id, 'publish');
            const done = page.locator('.toast', { hasText: '公開しました' });
            await expect.poll(async () => {
                if (await page.locator('.cfm-box').isVisible()) await page.click('.cfm-ok');
                return done.isVisible();
            }, { timeout: 20000 }).toBe(true);
            await page.evaluate(() => document.querySelectorAll('.toast').forEach((t) => t.remove()));
        };
        await pubOnGitHub(a);
        await pubOnGitHub(b);
        const pb = await pidOf(page, b);
        const pa = await pidOf(page, a);
        const bBefore = readGitHubFileForTest(gh, `${pb}/index.html`);
        expect(bBefore).toContain('本文B');
        await page.evaluate((id) => window.bookshelf.publishArticleStore.update(id, { title: '記事B896g改', blocks: [{ type: 'text', markdown: '本文B改' }] }), b);
        const aBefore = readGitHubFileForTest(gh, `${pa}/index.html`);
        await page.evaluate((id) => window.bookshelf.publishArticleStore.update(id, { blocks: [{ type: 'text', markdown: '本文A改' }] }), a);
        await pubOnGitHub(a);
        await expect.poll(() => readGitHubFileForTest(gh, `${pa}/index.html`)).not.toBe(aBefore);
        expect(readGitHubFileForTest(gh, `${pb}/index.html`)).toBe(bBefore);
        const index = readGitHubFileForTest(gh, 'index.html');
        expect(index).toContain('記事B896g');
        expect(index).not.toContain('記事B896g改');
        expect(readGitHubFileForTest(gh, 'profile.json')).toBeNull();
    });
});
