// イシュー#1065 (案イ) artFinish:「仕上げとpush」の面。push のパネル (#art-publish-modal) が全画面の面になり、
// 出る姿・見た目・タグ・足りない物・push が1つに集まる。切り替えが切の時の形は art-finish-1065.spec.js と今の spec が守る。
import { test, expect } from './helpers/test-base.js';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { mockSyncReady } from './helpers/sync.js';
import { addBlock, canvas, flushArtSaveAndRemote, flushArtRemoteNow, getArtBlocks, getArtDraft, getArtEditingId, setArtTextFsEditorValue, waitForArtDraft } from './helpers/art-editor.js';
import { bootAppForTest } from './helpers/gate-setup.js';
import { waitForHubStartupForTest, createHubStateForTest, seedHubDataForTest, seedHubLoginForTest, mockHubForTest } from './helpers/gate-hub.js';

const here = dirname(fileURLToPath(import.meta.url));
const UD = readFileSync(join(here, '../fixtures/fixture-userdata.json'), 'utf-8');
const LIB = readFileSync(join(here, '../fixtures/fixture-library.json'), 'utf-8');
const ARTICLES_PATH = 'private/publish/articles.json';
const BASE = Date.UTC(2026, 10, 1, 0, 0, 0);

// p1＝push済 (変更なし)・d1＝未push
function sampleArticles() {
    const mk = (id, title, extra) => Object.assign({
        id, slug: id, publicId: null, title, tags: [],
        blocks: [{ id: 'b-' + id, type: 'text', markdown: '本文' }],
        theme: { layout: 'book-a-shelf-a', color: 'gold-white' }, sourceShelfId: null,
        published: false, createdAt: BASE, updatedAt: BASE + 60000, lastBuiltAt: null,
    }, extra);
    return [
        mk('p1', '星屑の観測所を読んで', { published: true, publicId: 'pubp1xxxxx', lastBuiltAt: BASE + 60001 }),
        mk('d1', '雨の日の読書'),
    ];
}

async function boot(page, flags = {}, sync = { method: 'local', hub: { username: 'u1065' } }) {
    await page.addInitScript(([u, l, fl, sy]) => {
        for (const [k, v] of Object.entries(fl)) localStorage.setItem('bookshelf.flag.' + k, v);
        localStorage.setItem('virtualBookshelf_userData', u);
        localStorage.setItem('virtualBookshelf_library', l);
        localStorage.setItem('bookshelf_sync', JSON.stringify(sy));
    }, [UD, LIB, flags, sync]);
    await page.goto('index.html');
    await expect.poll(() => page.evaluate(() => !!(window.bookshelf && window.bookshelf.userData))).toBe(true);
    await page.evaluate(([arts, path]) => {
        window.bookshelf.saveUserData = async () => {};
        if (window.HubAuth) window.HubAuth.renderSignInButton = () => {};
        const mem = new Map([[path, { articles: arts }]]);
        const ad = window.bookshelf.storage.adapter;
        ad.readJSON = async (p) => (mem.has(p) ? JSON.parse(JSON.stringify(mem.get(p))) : null);
        ad.writeJSON = async (p, d) => { mem.set(p, JSON.parse(JSON.stringify(d))); };
    }, [sampleArticles(), ARTICLES_PATH]);
    await mockSyncReady(page, true);
    await page.evaluate(() => window.bookshelf.openPublishPagesModal());
    await expect(page.locator('#publish-pages-modal')).toBeVisible();
    await expect(page.locator('#art-list .pp-card[data-id="p1"]')).toBeVisible();
}
const stored = (page, id) => page.evaluate((id) => window.bookshelf.publishArticleStore.articles().find((a) => a.id === id) || null, id);
const openCard = (page, id) => page.locator(`#art-list .pp-card[data-id="${id}"] .pp-card-art`).click();
const view = (page) => page.locator('#art-edit-view');
const FIN = { artFinish: '1' };
const face = (page) => page.locator('#art-publish-modal');
const openFace = async (page) => {
    await page.locator('#art-publish-header').click();
    await expect(face(page)).toBeVisible();
    await expect(page.locator('#art-pub-title-text')).toHaveText('仕上げとpush');
    await expect.poll(() => page.locator('#art-fin-frame').getAttribute('data-look')).not.toBeNull(); // 出る姿が描けた
};
const frameText = (page) => page.frameLocator('#art-fin-frame').locator('body');

for (const vp of [{ name: 'PC 1280', width: 1280, height: 800 }, { name: 'スマホ 390', width: 390, height: 844 }]) {
    test.describe(`「仕上げとpush」の面 (イシュー#1065 artFinish・${vp.name})`, () => {
        test.use({ viewport: { width: vp.width, height: vp.height } });

        test('足りない物が在る時は［pushする］が押せず、理由が見える。行を押すとエディタへ戻る', async ({ page }) => {
            await boot(page, FIN);
            await openCard(page, 'd1');
            await expect(view(page)).toBeVisible();
            await page.locator('#art-publish-header').click();
            await expect(face(page)).toBeVisible();
            await expect(page.locator('#art-fin-note')).toHaveText('ここで変えた事は、pushしなくても残ります。');
            await expect(page.locator('#art-pub-go')).toBeDisabled();
            await expect(page.locator('#art-pub-check-sum')).toContainText('pushできません。あと1つ：本');
            const row = page.locator('.art-pub-check-row[data-check="books"]');
            await expect(row).toBeVisible();
            await expect(row).toContainText('本がありません');
            await row.click();
            await expect(face(page)).toBeHidden();
            await expect(view(page)).toBeVisible();
        });

        test('見た目を替えると出る姿がその場で変わり、pushせずに戻っても残る。選ぶ間も出る姿が見える', async ({ page }) => {
            await boot(page, FIN);
            await openCard(page, 'p1');
            await openFace(page);
            await expect(frameText(page)).toContainText('星屑の観測所を読んで');
            const before = await page.locator('#art-fin-frame').getAttribute('data-look');
            await page.locator('#art-look-btn').click();
            const sheet = page.locator('#art-look-sheet');
            await expect(sheet).toBeVisible();
            await sheet.locator('[data-look-kind="color"][aria-checked="false"]').first().click();
            await expect.poll(() => page.locator('#art-fin-frame').getAttribute('data-look')).not.toBe(before);
            // 選ぶ画面と出る姿が重ならず、出る姿が 150px 以上見えている
            const pv = await page.locator('#art-fin-pv-box').boundingBox();
            const panel = await sheet.locator('.art-add-sheet-panel').boundingBox();
            const seen = vp.width <= 900 ? Math.min(pv.y + pv.height, panel.y) - Math.max(pv.y, 0) : Math.min(pv.x + pv.width, panel.x) - pv.x;
            expect(seen).toBeGreaterThan(150);
            if (vp.width <= 900) await expect(page.locator('#art-pub-check')).toBeHidden();
            await page.goBack(); // 戻る1回で見た目の段だけ閉じる
            await expect(sheet).toBeHidden();
            await expect(face(page)).toBeVisible();
            const after = await page.locator('#art-fin-frame').getAttribute('data-look');
            await page.locator('#art-pub-close').click();
            await expect(face(page)).toBeHidden();
            const th = (await getArtDraft(page)).theme;
            expect(`${th.layout}/${th.color}`).toBe(after);
            await openFace(page);
            expect(await page.locator('#art-fin-frame').getAttribute('data-look')).toBe(after);
        });

        test('何も変えずに面へ進んで戻っても updatedAt は変わらない。戻る1回で面、もう1回で一覧', async ({ page }) => {
            await boot(page, FIN);
            const before = await stored(page, 'p1');
            await openCard(page, 'p1');
            await openFace(page);
            await page.goBack();
            await expect(face(page)).toBeHidden();
            await expect(view(page)).toBeVisible();
            await page.goBack();
            await expect(page.locator('#art-list .pp-card[data-id="p1"]')).toBeVisible();
            const after = await stored(page, 'p1');
            expect(after.updatedAt).toBe(before.updatedAt);
            expect(after.lastBuiltAt).toBe(before.lastBuiltAt);
        });

        test('タグは面の行から付け、［完了］で面へ戻る。pushせずにエディタへ戻っても残る。Esc は上の段だけ閉じる', async ({ page }) => {
            await boot(page, FIN);
            await openCard(page, 'p1');
            await openFace(page);
            await page.locator('#art-tag-row').click();
            const sheet = page.locator('#art-tag-sheet');
            await expect(sheet).toBeVisible();
            await page.locator('#art-tag-new').fill('天文');
            await page.locator('#art-tag-new-add').click();
            await page.locator('#art-tag-sheet-done').click();
            await expect(sheet).toBeHidden();
            await expect(face(page)).toBeVisible();
            await expect(page.locator('#art-tag-row-val')).toContainText('天文');
            // タグの段から戻る1回で面へ帰る (エディタまで落ちない)
            await page.locator('#art-tag-row').click();
            await expect(sheet).toBeVisible();
            await page.goBack();
            await expect(sheet).toBeHidden();
            await expect(face(page)).toBeVisible();
            await expect(page.locator('#art-pub-go')).toBeVisible();
            // 見た目の段を Esc で閉じても、面は残る
            await page.locator('#art-look-btn').click();
            await expect(page.locator('#art-look-sheet')).toBeVisible();
            await page.keyboard.press('Escape');
            await expect(page.locator('#art-look-sheet')).toBeHidden();
            await expect(face(page)).toBeVisible();
            await page.keyboard.press('Escape');
            await expect(face(page)).toBeHidden();
            await expect(view(page)).toBeVisible();
            expect((await getArtDraft(page)).tags).toEqual(['天文']);
            await page.goBack(); // 段が余っていない＝エディタから戻る1回で一覧
            await expect(page.locator('#art-list .pp-card[data-id="p1"]')).toBeVisible();
        });

        test('ユーザー名が無い時は足りない物に出て、押すと設定のアカウントへ行く', async ({ page }) => {
            await boot(page, FIN, { method: 'local', hub: {} });
            await openCard(page, 'p1');
            await expect(page.locator('#art-needs')).toContainText('ユーザー名');
            await page.locator('#art-publish-header').click();
            await expect(face(page)).toBeVisible();
            await expect(page.locator('#art-pub-go')).toBeDisabled();
            const row = page.locator('.art-pub-check-row[data-check="username"]');
            await expect(row).toContainText('URLに使うユーザー名がまだです');
            await row.click();
            await expect(page.locator('#settings-modal')).toBeVisible();
            await expect(face(page)).toBeHidden();
        });

        test('push すると同じ面が「pushしました」に変わり、記事の URL が上に出る。［一覧へ］で一覧へ帰る', async ({ page }) => {
            const hub = createHubStateForTest();
            seedHubDataForTest(hub);
            await seedHubLoginForTest(page, hub, { method: 'hub', library: false });
            await mockHubForTest(page, hub);
            await page.addInitScript(() => localStorage.setItem('bookshelf.flag.artFinish', '1'));
            await bootAppForTest(page);
            await waitForHubStartupForTest(page);
            await page.evaluate(() => window.bookshelf.openPublishPagesModal());
            await page.locator('#art-new').click();
            await canvas(page).locator('h1').first().click();
            const inp = canvas(page).locator('input.art-cv-title');
            await inp.fill('面から push する記事');
            await inp.blur();
            await addBlock(page, 'book');
            await page.locator('#art-drawer-list .art-drawer-item').first().click();
            await expect.poll(async () => (await getArtBlocks(page)).some((b) => b.asin)).toBe(true);
            const done = page.locator('#art-fs-done');
            if (await done.isVisible()) await done.click();
            await expect(page.locator('#art-needs')).toBeHidden();
            await page.locator('#art-publish-header').click();
            await expect(face(page)).toBeVisible();
            await expect(page.locator('#art-fin-ad-first')).toBeVisible(); // 無料プランの確かめは止める物に入れず、広告の行で先に知らせる
            await expect(page.locator('#art-pub-go')).toBeEnabled();
            await page.locator('#art-pub-target-change').scrollIntoViewIfNeeded(); // 下へ送った所から push しても、URL は見える所に出る
            await page.locator('#art-pub-go').click();
            await page.getByRole('button', { name: '同意してpush' }).click();
            await expect(page.locator('#art-pub-done')).toBeVisible({ timeout: 15000 });
            await expect(page.locator('#art-pub-title-text')).toHaveText('pushしました');
            await expect(page.locator('#art-pub-url')).toHaveText(/^https:\/\/bookshelf\.asayake\.org\/hahero\/[^/]+\/$/);
            await expect(page.locator('#art-pub-url')).toBeInViewport();
            await expect(page.locator('#art-fin-admin a')).toBeVisible();
            await expect(page.locator('#art-pub-go')).toBeHidden(); // push の後の主のボタンは［一覧へ］
            await expect(page.locator('#art-fin-to-list')).toHaveClass(/btn-primary/);
            // URL は出る姿より上
            const y = async (sel) => (await page.locator(sel).boundingBox()).y;
            if (vp.width <= 900) expect(await y('#art-pub-done')).toBeLessThan(await y('#art-fin-pv'));
            await page.locator('#art-fin-to-list').click();
            await expect(face(page)).toBeHidden();
            await expect(page.locator('#art-list-view')).toBeVisible();
            await expect(page.locator('#art-list .pp-card')).toHaveCount(1);
        });

        test('面の押せる物は 44px 以上で、横にはみ出さない', async ({ page }) => {
            await boot(page, FIN);
            await openCard(page, 'p1');
            await openFace(page);
            const bad = await page.evaluate(() => {
                const out = [];
                const m = document.getElementById('art-publish-modal');
                m.querySelectorAll('#art-pub-close, #art-fin-w-sp, #art-fin-w-pc, #art-look-btn, #art-tag-row, #art-pub-go').forEach((el) => {
                    const r = el.getBoundingClientRect();
                    if (!r.width) { out.push(`${el.id}: 見えない`); return; }
                    if (window.innerWidth <= 900 && r.height < 43.5) out.push(`${el.id}: 高さ ${r.height}`);
                    if (r.left < -0.5 || r.right > window.innerWidth + 0.5) out.push(`${el.id}: はみ出し`);
                });
                const body = m.querySelector('.art-pub-body');
                if (body.scrollWidth > body.clientWidth + 1) out.push(`body: 横に ${body.scrollWidth - body.clientWidth}px`);
                return out;
            });
            expect(bad).toEqual([]);
        });
    });
}
