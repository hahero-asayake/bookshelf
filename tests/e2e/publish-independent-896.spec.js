// イシュー#896: 記事は1本ずつ独立して公開し、書いた人の部分 (名前・自己紹介・アイコン) は部品 profile.json で配る時に差し込む。
// 切り替え bookshelf.flag.pubPerArticle が入 (既定) の道を、ハブの模擬 (gate-hub.js: deletes・GET /publish/file・
// 配る時に cf-worker/author-part.js の applyAuthorPart を通す) で通す。今の道 ('0') の期待は publish-profile.spec.js 等が守る。
import { test, expect } from './helpers/test-base.js';
import { bootAppForTest } from './helpers/gate-setup.js';
import { createHubStateForTest, seedHubDataForTest, seedHubLoginForTest, mockHubForTest, waitForHubStartupForTest, HUB_BASE } from './helpers/gate-hub.js';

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

// TODO(#896 step4 の続き): 下の3つの口 (_artPublishArticle・_artUnpublish・_pubPageReflect) は lint:internal-refs の上限を3件越える。
// 人の操作 (一覧の行の公開・⋯の取り消し・#pub-reflect-btn) へ置き換える (一覧の行の [data-act=publish] は今の一覧に出ない＝要調査)。
async function publish(page, hub, id) {
    const before = (hub.publishes || []).length;
    const p = page.evaluate((id) => window.bookshelf._artPublishArticle(id), id);
    await expect.poll(async () => {
        if (await page.locator('.cfm-box').isVisible()) await page.click('.cfm-ok');
        return (hub.publishes || []).length;
    }).toBeGreaterThan(before);
    await p;
    return hub.publishes[hub.publishes.length - 1];
}

async function unpublish(page, id) {
    await page.evaluate((id) => window.bookshelf._artUnpublish(id, { confirmed: true, quiet: true }), id);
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

    test('② 自己紹介を変えて反映: 記事のファイルを送らず、記事のページは前とバイト一致・配った A のページに新しい自己紹介', async ({ page }) => {
        const hub = await setup(page);
        const a = await createArticle(page, '記事A896r', '本文A');
        await publish(page, hub, a);
        const pa = await pidOf(page, a);
        const aBefore = siteText(hub, `${pa}/index.html`);
        await page.evaluate(async () => {
            const s = window.bookshelf.userData.settings;
            s.publicProfile = { ...(s.publicProfile || {}), bio: '新しい自己紹介896' };
            await window.bookshelf.saveUserData();
        });
        const before = hub.publishes.length;
        const r = await page.evaluate(() => window.bookshelf._pubPageReflect());
        expect(r && r.ok).toBe(true);
        expect(hub.publishes.length).toBe(before + 1);
        const last = hub.publishes[hub.publishes.length - 1];
        expect(last.files.filter((f) => /^[^/]+\//.test(f))).toEqual([]);
        expect(last.files).toContain('profile.json');
        expect(siteText(hub, `${pa}/index.html`)).toBe(aBefore);
        // 配る時に部品が差し込まれる
        const served = await page.evaluate(async (u) => (await fetch(u)).text(), `${HUB_BASE}/public/${hub.siteId}/${pa}/index.html`);
        expect(served).toContain('新しい自己紹介896');
        expect(served).not.toBe(aBefore);
    });

    test('③ A を取り消す: A のファイルが消え B は一致', async ({ page }) => {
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
});
