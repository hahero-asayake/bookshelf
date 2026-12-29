// イシュー#1065 (案イ) artFinish: 切り替え bookshelf.flag.artFinish='1' の時、記事は開いたらすぐ書ける。
// 閲覧⇄編集の切り替え・［編集］［完了］・390 の下の帯を出さず、頭は ← ・題 (読むだけ)・状態・［仕上げとpush］・⋯。
// 段は「記事を開いている段」の1つ＝戻る1回で一覧。開いて戻っただけでは updatedAt を進めない。
// 切り替えが '0' (この時点の既定) の時は前の形のまま。PC (1280) と 390 の両方で流す。
import { test, expect } from './helpers/test-base.js';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { mockSyncReady } from './helpers/sync.js';
import { canvas, flushArtSaveAndRemote, flushArtRemoteNow, getArtEditingId } from './helpers/art-editor.js';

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

async function boot(page, flags = {}) {
    await page.addInitScript(([u, l, fl]) => {
        for (const [k, v] of Object.entries(fl)) localStorage.setItem('bookshelf.flag.' + k, v);
        localStorage.setItem('virtualBookshelf_userData', u);
        localStorage.setItem('virtualBookshelf_library', l);
        localStorage.setItem('bookshelf_sync', JSON.stringify({ method: 'local', hub: { username: 'u1065' } }));
    }, [UD, LIB, flags]);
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

for (const vp of [{ name: 'PC 1280', width: 1280, height: 800 }, { name: 'スマホ 390', width: 390, height: 844 }]) {
    test.describe(`エディタは開いたらすぐ書ける (イシュー#1065 artFinish・${vp.name})`, () => {
        test.use({ viewport: { width: vp.width, height: vp.height } });

        test('新しい記事: 開いた時から書ける状態・頭は題 (読むだけ) と［仕上げとpush］・題は記事の中で打つと頭も変わる・変えた直後に「保存済み」が見える', async ({ page }) => {
            await boot(page, { artFinish: '1' });
            await page.locator('#art-new').click();
            await expect(view(page)).toBeVisible();
            await expect(view(page)).toHaveAttribute('data-art-mode', 'edit');
            await expect(view(page)).toHaveClass(/is-finish/);
            // 切り替えの押す所・390 の下の帯・頭の見た目のボタンは出ない
            for (const id of ['art-mode-edit', 'art-mode-done', 'art-edit-bottom-bar', 'art-look-btn']) await expect(page.locator('#' + id)).toBeHidden();
            // 頭: 題は打てる欄でない (入力欄は出ない)・主の色の押す所は［仕上げとpush］の1つ
            await expect(page.locator('#art-title')).toBeHidden();
            await expect(page.locator('#art-title-text')).toBeVisible();
            await expect(page.locator('#art-title-text')).toHaveText('無題の記事');
            await expect(page.locator('#art-publish-header')).toBeVisible();
            await expect(page.locator('#art-publish-header')).toHaveText('仕上げとpush');
            await expect(page.locator('#art-edit-view .art-hd .btn-primary:visible')).toHaveCount(1);
            // 題は記事の中で打つ (［編集］を押さずに打てる)
            await canvas(page).locator('h1').first().click();
            const inp = canvas(page).locator('input.art-cv-title');
            await expect(inp).toBeVisible();
            await inp.fill('月の裏側の図書館');
            await expect(page.locator('#art-title-text')).toHaveText('月の裏側の図書館');
            await inp.blur();
            // 変えた直後に、保存できた事が頭の状態の行で見える (F40・390 でも)
            await flushArtSaveAndRemote(page);
            await expect(page.locator('#art-save-status')).toBeVisible();
            await expect(page.locator('#art-save-status')).toContainText('保存済み', { timeout: 10000 });
            const id = await getArtEditingId(page);
            expect((await stored(page, id)).title).toBe('月の裏側の図書館');
        });

        test('push済みの記事を開いて、何も変えずに ← で一覧へ戻っても updatedAt は変わらない', async ({ page }) => {
            await boot(page, { artFinish: '1' });
            const before = await stored(page, 'p1');
            await openCard(page, 'p1');
            await expect(view(page)).toHaveAttribute('data-art-mode', 'edit');
            await expect(page.locator('#art-title-text')).toHaveText('星屑の観測所を読んで');
            await expect(canvas(page).locator('h1').first()).toBeVisible();
            await page.locator('#art-back').click();
            await expect(page.locator('#art-list-view')).toBeVisible();
            await flushArtRemoteNow(page);
            const after = await stored(page, 'p1');
            expect(after.updatedAt).toBe(before.updatedAt);
            expect(after.lastBuiltAt).toBe(before.lastBuiltAt);
        });

        // 段は「記事を開いている段」の1つだけ (編集の段を積まない)。戻るを ← と同じ道にする切り替え (artSwipeExit) が切でも1回で一覧へ帰る
        for (const swipe of [null, '0']) {
            test(`戻る1回で一覧へ帰る。その時も updatedAt は変わらない (artSwipeExit=${swipe === null ? '既定' : swipe})`, async ({ page }) => {
                await boot(page, Object.assign({ artFinish: '1' }, swipe === null ? {} : { artSwipeExit: swipe }));
                const before = await stored(page, 'p1');
                await openCard(page, 'p1');
                await expect(view(page)).toHaveAttribute('data-art-mode', 'edit');
                await expect(canvas(page).locator('h1').first()).toBeVisible();
                await page.goBack();
                await expect(page.locator('#art-list-view')).toBeVisible();
                await expect(view(page)).toBeHidden();
                await expect(page.locator('#publish-pages-modal')).toBeVisible();
                await flushArtRemoteNow(page);
                expect((await stored(page, 'p1')).updatedAt).toBe(before.updatedAt);
            });
        }

        test('切り替えが 0 の時は前の形のまま (閲覧の状態で開き、［編集］と題の入力欄が在る)', async ({ page }) => {
            await boot(page, { artFinish: '0' });
            await openCard(page, 'p1');
            await expect(view(page)).toHaveAttribute('data-art-mode', 'view');
            await expect(view(page)).not.toHaveClass(/is-finish/);
            await expect(page.locator('#art-mode-edit')).toBeVisible();
            await expect(page.locator('#art-title')).toBeVisible();
            await expect(page.locator('#art-title')).toHaveValue('星屑の観測所を読んで');
            await expect(page.locator('#art-title-text')).toBeHidden();
            await page.locator('#art-mode-edit').click();
            await expect(view(page)).toHaveAttribute('data-art-mode', 'edit');
            await expect(page.locator('#art-publish-header .art-hd-lbl')).toHaveText('push');
        });
    });
}
