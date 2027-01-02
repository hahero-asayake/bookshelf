// イシュー#1065 (案イ) artFinish: 切り替え bookshelf.flag.artFinish='1' の時、記事は開いたらすぐ書ける。
// 閲覧⇄編集の切り替え・［編集］［完了］・390 の下の帯を出さず、頭は ← ・題 (読むだけ)・状態・［仕上げとpush］・⋯。
// 段は「記事を開いている段」の1つ＝戻る1回で一覧。開いて戻っただけでは updatedAt を進めない。
// 既定は入。切り替えが '0' の時は前の形のまま (前の形で push できる事は art-before-finish-1065.spec.js)。PC (1280) と 390 の両方で流す。
import { test, expect } from './helpers/test-base.js';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { mockSyncReady } from './helpers/sync.js';
import { addBlock, canvas, flushArtSaveAndRemote, flushArtRemoteNow, getArtBlocks, getArtDraft, getArtEditingId, setArtTextFsEditorValue, waitForArtDraft, waitForArtSheetSettled } from './helpers/art-editor.js';
import { bootAppForTest } from './helpers/gate-setup.js';
import { waitForHubStartupForTest, createHubStateForTest, seedHubDataForTest, seedHubLoginForTest, mockHubForTest } from './helpers/gate-hub.js';

const here = dirname(fileURLToPath(import.meta.url));
const UD = readFileSync(join(here, '../fixtures/fixture-userdata.json'), 'utf-8');
const LIB = readFileSync(join(here, '../fixtures/fixture-library.json'), 'utf-8');
const ARTICLES_PATH = 'private/publish/articles.json';
const BASE = Date.UTC(2026, 10, 1, 0, 0, 0);

// p1＝push済 (変更なし)・d1＝未push
function sampleArticles(markdown = '本文') {
    const mk = (id, title, extra) => Object.assign({
        id, slug: id, publicId: null, title, tags: [],
        blocks: [{ id: 'b-' + id, type: 'text', markdown }],
        theme: { layout: 'book-a-shelf-a', color: 'gold-white' }, sourceShelfId: null,
        published: false, createdAt: BASE, updatedAt: BASE + 60000, lastBuiltAt: null,
    }, extra);
    return [
        mk('p1', '星屑の観測所を読んで', { published: true, publicId: 'pubp1xxxxx', lastBuiltAt: BASE + 60001 }),
        mk('d1', '雨の日の読書'),
    ];
}

async function boot(page, flags = {}, sync = { method: 'local', hub: { username: 'u1065' } }, markdown = undefined) {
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
    }, [sampleArticles(markdown), ARTICLES_PATH]);
    await mockSyncReady(page, true);
    await page.evaluate(() => window.bookshelf.openPublishPagesModal());
    await expect(page.locator('#publish-pages-modal')).toBeVisible();
    await expect(page.locator('#art-list .pp-card[data-id="p1"]')).toBeVisible();
}
const stored = (page, id) => page.evaluate((id) => window.bookshelf.publishArticleStore.articles().find((a) => a.id === id) || null, id);
const openCard = (page, id) => page.locator(`#art-list .pp-card[data-id="${id}"] .pp-card-art`).click();
const view = (page) => page.locator('#art-edit-view');
const FIN = { artFinish: '1' };
const HUB = { method: 'local', hub: { username: 'u1065', apiBase: 'https://hub.example.test', bookshelfBase: 'https://reads.example.test/u1065/' } };
const GITHUB = { method: 'local', hub: { username: 'u1065', apiBase: 'https://hub.example.test' }, github: { login: 'gh1065', token: 'x' }, publish: { target: 'github', owner: 'gh1065', repo: 'my-books' } };
const menuTexts = (page) => page.locator('#art-more-menu .art-more-item:visible').allInnerTexts().then((a) => a.map((t) => t.trim().replace(/（\d\d:\d\d）/, '（時刻）')));
const openMenu = async (page) => { await page.locator('#art-more-btn').click(); await expect(page.locator('#art-more-menu')).toBeVisible(); };
// 題を記事の中で打つ
async function typeTitle(page, text) {
    await canvas(page).locator('h1').first().click();
    const inp = canvas(page).locator('input.art-cv-title');
    await inp.fill(text);
    await inp.blur();
}
// ⋯ →「この記事を開いた時点に戻す」→ 確かめの箱の［戻す］
async function revert(page) {
    await openMenu(page);
    await expect(page.locator('#art-revert')).not.toHaveAttribute('aria-disabled', 'true');
    await page.locator('#art-revert').click();
    const dlg = page.locator('.cfm-overlay');
    await expect(dlg).toContainText('この記事を開いてから変えた、タイトル・ブロック・見た目・タグが全部消えます。');
    await expect(dlg).toContainText('別の端末で変えた所は残ります');
    await page.locator('.cfm-ok').click();
    await expect(page.locator('.toast-message', { hasText: /この記事を開いた時点（\d\d:\d\d）に戻しました/ })).toBeVisible();
}
// 押せる所の座標 (親の画面・キャンバスの中)。44px は実際に当たる範囲で見る
const badSpots = (page, head) => page.evaluate((head) => {
    const out = [];
    const scan = (doc, sel, where) => {
        const win = doc.defaultView; const W = doc.documentElement.clientWidth;
        if (doc.documentElement.scrollWidth > W) out.push(`${where}: 横に送れる ${doc.documentElement.scrollWidth}>${W}`);
        const boxes = [...doc.querySelectorAll(sel)].filter((e) => e.getClientRects().length && win.getComputedStyle(e).visibility !== 'hidden').map((e) => {
            // 押せる範囲は、箱の外側を1px ずつ実際に当てて数える (::after で広げた分も入る)。座標の端数で1px 少なく出るので 43 から通す
            const r = e.getBoundingClientRect(); const cx = r.left + r.width / 2; const cy = r.top + r.height / 2;
            const own = (x, y) => { const h = doc.elementFromPoint(x, y); return !!h && (h === e || e.contains(h)); };
            const reach = (dx, dy, from) => { let d = 0; while (d < 22 && own(cx + dx * (from + d + 0.5), cy + dy * (from + d + 0.5))) d++; return d; };
            const seen = own(cx, cy);
            return { n: e.id || e.className, l: r.left, r: r.right, t: r.top, b: r.bottom, w: r.width + (seen ? reach(1, 0, r.width / 2) + reach(-1, 0, r.width / 2) : 0), h: r.height + (seen ? reach(0, 1, r.height / 2) + reach(0, -1, r.height / 2) : 0) };
        });
        for (const x of boxes) {
            if (x.w < 43 || x.h < 43) out.push(`${where}: 44px 未満 ${x.n} ${x.w}x${x.h}`);
            if (x.l < -0.5 || x.r > W + 0.5) out.push(`${where}: はみ出し ${x.n}`);
        }
        for (let i = 0; i < boxes.length; i++) for (let j = i + 1; j < boxes.length; j++) {
            const [a, b] = [boxes[i], boxes[j]];
            if (Math.min(a.r, b.r) - Math.max(a.l, b.l) > 0.5 && Math.min(a.b, b.b) - Math.max(a.t, b.t) > 0.5) out.push(`${where}: 重なり ${a.n} と ${b.n}`);
        }
    };
    scan(document, head, '頭');
    scan(document.getElementById('art-canvas-frame').contentDocument, '.art-cv-ins-btn, .art-cv-more, .art-cv-grip', '記事の中');
    return out;
}, head);

for (const vp of [{ name: 'PC 1280', width: 1280, height: 800 }, { name: 'スマホ 390', width: 390, height: 844 }]) {
    test.describe(`エディタは開いたらすぐ書ける (イシュー#1065 artFinish・${vp.name})`, () => {
        test.use({ viewport: { width: vp.width, height: vp.height } });

        test('新しい記事: 開いた時から書ける状態・頭は題 (読むだけ) と［仕上げと送信］・題は記事の中で打つと頭も変わる・変えた直後に「保存済み」が見える', async ({ page }) => {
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
            await expect(page.locator('#art-publish-header')).toHaveText('仕上げと送信');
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

        test('送信済の記事を開いて、何も変えずに ← で一覧へ戻っても updatedAt は変わらない', async ({ page }) => {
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

        test('ブロックの間の小さな＋は常に見え、押すとその場所に文章を足せる。末尾は［ブロックを追加］', async ({ page }) => {
            await boot(page, FIN);
            await openCard(page, 'd1');
            const ins = canvas(page).locator('.art-cv-ins-btn');
            await expect(ins).toHaveCount(2);
            await expect(ins.first()).toHaveAccessibleName('ここにブロックを追加');
            await expect(ins.first()).toHaveCSS('opacity', '1');
            await expect(ins.last()).toHaveText('ブロックを追加');
            const box = await ins.first().boundingBox();
            expect(Math.min(box.width, box.height)).toBeGreaterThanOrEqual(44);
            // 線が、つまみ (左上)・種類の札 (右上) と重ならない
            const hit = await canvas(page).locator('.art-cv-ins-line').first().evaluate((row) => {
                const cs = getComputedStyle(row, '::before'); const r = row.getBoundingClientRect(); const y = r.top + r.height / 2;
                const l = r.left + parseFloat(cs.left); const rt = r.right - parseFloat(cs.right);
                return [...document.querySelectorAll('.art-cv-more, .art-cv-grip')].filter((e) => { const b = e.getBoundingClientRect(); return b.top <= y && b.bottom >= y && b.left < rt && b.right > l; }).length;
            });
            expect(hit).toBe(0);
            await addBlock(page, 'text', 'first');
            await setArtTextFsEditorValue(page, '先頭に足した文');
            await page.locator('#art-fs-done').click();
            await expect(canvas(page).locator('section.art-cv-blk').first()).toContainText('先頭に足した文');
            expect((await getArtBlocks(page)).map((b) => b.markdown)).toEqual(['先頭に足した文', '本文']);
        });

        test('「あと n つ」は push を止める物を開いた時から出し、題と本を入れると消える', async ({ page }) => {
            await boot(page, FIN);
            await page.locator('#art-new').click();
            const needs = page.locator('#art-needs');
            await expect(needs).toBeVisible();
            // 390 は数だけ (題の下の1行に保存の状態と並べる)・広い幅は名前まで (イシュー#1189)
            const short = (t) => (vp.width === 390 ? t.replace(/：.*/, '') : t);
            await expect(needs).toHaveText(short('あと2つ：タイトル・本'));
            // 題を打たずに2回保存しても (保存の時に「無題の記事」が入る)、題は足りないまま
            for (const t of ['1つ目', '2つ目']) {
                await addBlock(page, 'text');
                await setArtTextFsEditorValue(page, t);
                await page.locator('#art-fs-done').click();
                await flushArtSaveAndRemote(page);
            }
            await expect.poll(async () => (await getArtDraft(page)).title).toBe('無題の記事');
            await expect(needs).toHaveText(short('あと2つ：タイトル・本'));
            await typeTitle(page, '月の裏側の図書館');
            await expect(needs).toHaveText(short('あと1つ：本'));
            await expect(needs).toBeVisible(); // 390 では、変えた直後の数秒は保存の状態に譲ってから戻る
            await addBlock(page, 'book');
            await page.locator('#art-drawer-list .art-drawer-item').first().click();
            await expect.poll(async () => (await getArtBlocks(page)).some((b) => b.asin)).toBe(true);
            await expect(needs).toBeHidden();
            await expect(needs).toHaveText('');
        });

        test('「あと n つ」は「…」で切れない (390 は数だけ・PC は名前を全部並べる。名前は title でも読める)', async ({ page }) => {
            const needs = page.locator('#art-needs');
            const cut = () => needs.evaluate((e) => e.scrollWidth - e.clientWidth);
            // ユーザー名がまだ (送り先は Asayake Reads)＝題・本・ユーザー名の3つ
            await boot(page, FIN, { method: 'local', hub: {} });
            await page.locator('#art-new').click();
            await expect(needs).toBeVisible();
            await expect(needs).toHaveText(vp.width === 390 ? 'あと3つ' : 'あと3つ：タイトル・本・ユーザー名');
            expect(await cut()).toBeLessThanOrEqual(0);
            // 全部の名前は title で読める
            await expect(needs).toHaveAttribute('title', /タイトルがありません・.*本がありません/);
            await typeTitle(page, '月の裏側の図書館');
            await expect(needs).toHaveText(vp.width === 390 ? 'あと2つ' : 'あと2つ：本・ユーザー名');
            await expect(needs).toBeVisible();
            expect(await cut()).toBeLessThanOrEqual(0);
            await addBlock(page, 'book');
            await page.locator('#art-drawer-list .art-drawer-item').first().click();
            await expect(needs).toHaveText(vp.width === 390 ? 'あと1つ' : 'あと1つ：ユーザー名');
            await page.locator('#art-fs-done').click(); // 本の全画面から記事へ戻る
            await expect(needs).toBeVisible();
            expect(await cut()).toBeLessThanOrEqual(0);
            if (vp.width === 390) { // 画面の幅が変わったら選び直す
                await page.setViewportSize({ width: 320, height: 700 });
                await expect.poll(cut).toBeLessThanOrEqual(0);
                // 変えた直後 (保存の状態に譲って出ていない間) に選んだ字も、戻った時に切れない
                await typeTitle(page, '');
                await expect(needs).toHaveText(/^あと2つ/);
                await expect(needs).toBeVisible();
                expect(await cut()).toBeLessThanOrEqual(0);
            }
        });

        test('マウスで記事を開いた時は ← にフォーカスの輪を出さない (一覧へ戻った時の行も同じ)。キーで開いた時は初めから出る (フォーカスの置き場は同じ)', async ({ page }) => {
            await boot(page, FIN);
            const ring = () => page.locator('#art-back').evaluate((e) => getComputedStyle(e).outlineStyle !== 'none');
            await openCard(page, 'd1');
            await expect(page.locator('#art-back')).toBeFocused();
            expect(await ring()).toBe(false);
            await page.locator('#art-back').click();
            await expect(page.locator('#art-list-view')).toBeVisible();
            await expect.poll(() => page.evaluate(() => document.activeElement.className)).toContain('pp-card-art');
            expect(await page.evaluate(() => getComputedStyle(document.activeElement).outlineStyle)).toBe('none');
            // キーで開くと、初めから輪が出る
            await page.keyboard.press('Enter');
            await expect(page.locator('#art-back')).toBeFocused();
            expect(await ring()).toBe(true);
            // マウスで開いた後でも、キーを押したら出る
            await page.locator('#art-back').click();
            await expect(page.locator('#art-list-view')).toBeVisible();
            await page.locator('#art-list-search').click(); // 一覧の別の所を押してから開く
            await openCard(page, 'p1');
            await expect(page.locator('#art-back')).toBeFocused();
            expect(await ring()).toBe(false);
            await page.keyboard.press('Shift');
            await expect.poll(ring).toBe(true);
        });

        test('記事の ⋯: 未送信 は 複製・戻す・削除。送信済は URL のコピーと管理画面 (送り先が GitHub の時は管理画面なし)。push は無い', async ({ page }) => {
            await boot(page, FIN, HUB);
            await openCard(page, 'd1');
            await openMenu(page);
            expect(await menuTexts(page)).toEqual(['複製', 'この記事を開いた時点（時刻）に戻す', '削除']);
            // 変えていない時は押せない (理由つき)
            await expect(page.locator('#art-revert')).toHaveAttribute('aria-disabled', 'true');
            await expect(page.locator('#art-revert')).toHaveAttribute('title', '開いてから変えた所はありません。');
            await page.locator('#art-revert').click({ force: true }); // aria-disabled でも押下は届き、理由を知らせる
            await expect(page.locator('.toast-message', { hasText: '開いてから変えた所はありません' })).toBeVisible();
            await expect(page.locator('.cfm-overlay')).toHaveCount(0);
            await page.locator('#art-back').click();
            await openCard(page, 'p1');
            await expect(page.locator('#art-title-text')).toHaveText('星屑の観測所を読んで');
            await openMenu(page);
            expect(await menuTexts(page)).toEqual(['複製', '記事の URL をコピー', '管理画面で開く', 'この記事を開いた時点（時刻）に戻す', '削除']);
            await expect(page.locator('#art-open-admin')).toHaveAttribute('href', /\/me\?tab=posts$/);
            await page.evaluate(() => { navigator.clipboard.writeText = async (t) => { window.__copied = t; }; });
            await page.locator('#art-copy-url').click();
            await expect(page.locator('.toast-message', { hasText: '記事の URL をコピーしました' })).toBeVisible();
            expect(await page.evaluate(() => window.__copied)).toBe('https://reads.example.test/u1065/pubp1xxxxx/');
            await expect(page.locator('#art-tag-row')).toBeHidden(); // タグの行は題の下に出さない
        });

        test('記事の ⋯: 送り先が GitHub の 送信済は、GitHub の URL をコピーでき、管理画面は出ない', async ({ page }) => {
            await boot(page, FIN, GITHUB);
            await openCard(page, 'p1');
            await openMenu(page);
            expect(await menuTexts(page)).toEqual(['複製', '記事の URL をコピー', 'この記事を開いた時点（時刻）に戻す', '削除']);
            await page.evaluate(() => { navigator.clipboard.writeText = async (t) => { window.__copied = t; }; });
            await page.locator('#art-copy-url').click();
            await expect.poll(() => page.evaluate(() => window.__copied)).toBe('https://gh1065.github.io/my-books/pubp1xxxxx/');
        });

        test('この記事を開いた時点に戻す: 途中の保存が届いた後でも、開いた時の中身に戻り、開き直しても同じ', async ({ page }) => {
            await boot(page, FIN);
            const before = await stored(page, 'p1');
            await openCard(page, 'p1');
            await typeTitle(page, '変えた題');
            await addBlock(page, 'text');
            await setArtTextFsEditorValue(page, '足した文');
            await page.locator('#art-fs-done').click();
            await flushArtSaveAndRemote(page);
            expect((await stored(page, 'p1')).title).toBe('変えた題');
            expect((await stored(page, 'p1')).blocks).toHaveLength(2);
            await revert(page);
            await expect(page.locator('#art-title-text')).toHaveText(before.title);
            await expect(canvas(page).locator('section.art-cv-blk')).toHaveCount(1);
            await expect(canvas(page).locator('body')).not.toContainText('足した文');
            await flushArtSaveAndRemote(page);
            // 中身は開いた時と同じ。時刻は巻き戻さない (保存先の合わせと食い違うため)＝札は「push後に変更あり」
            const after = await stored(page, 'p1');
            expect(after.title).toBe(before.title);
            expect(after.blocks).toEqual(before.blocks);
            expect(after.theme).toEqual(before.theme);
            expect(after.tags).toEqual(before.tags);
            expect(after.updatedAt).toBeGreaterThan(before.updatedAt);
            await expect(page.locator('#art-save-status')).toHaveText('● 送信後に変更あり', { timeout: 10000 });
            await openMenu(page);
            await expect(page.locator('#art-revert')).toHaveAttribute('aria-disabled', 'true');
            await page.keyboard.press('Escape');
            // 開き直しても、開いた時の中身のまま
            await page.locator('#art-back').click();
            await openCard(page, 'p1');
            await expect(page.locator('#art-title-text')).toHaveText(before.title);
            await expect(canvas(page).locator('section.art-cv-blk')).toHaveCount(1);
        });

        test('⋯ の「下へ」で動かした後は［元に戻す］で前の並びに戻る', async ({ page }) => {
            await boot(page, FIN);
            await openCard(page, 'd1');
            await addBlock(page, 'text');
            await setArtTextFsEditorValue(page, '2つ目');
            await page.locator('#art-fs-done').click();
            await expect(canvas(page).locator('.art-cv-more')).toHaveCount(2);
            await canvas(page).locator('.art-cv-more').first().click();
            await page.locator('#art-blk-menu [data-blk-act="down"]').click();
            await expect.poll(async () => (await getArtBlocks(page)).map((b) => b.markdown)).toEqual(['2つ目', '本文']);
            const toast = page.locator('.toast', { hasText: 'ブロックを移動しました' });
            await toast.getByRole('button', { name: '元に戻す' }).click();
            await expect.poll(async () => (await getArtBlocks(page)).map((b) => b.markdown)).toEqual(['本文', '2つ目']);
        });

        if (vp.width === 390) test('390: 頭・⋯・記事の中の押す所に、44px 未満・横のはみ出し・重なりが無い', async ({ page }) => {
            await boot(page, FIN, HUB);
            await openCard(page, 'p1');
            await expect(canvas(page).locator('.art-cv-more')).toHaveCount(1);
            await expect(page.locator('#art-needs')).toHaveText('あと1つ');
            expect(await badSpots(page, '#art-edit-view .art-hd button')).toEqual([]);
            await openMenu(page);
            expect(await badSpots(page, '#art-more-menu .art-more-item')).toEqual([]);
        });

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
            await expect(page.locator('#art-publish-header .art-hd-lbl')).toHaveText('送信');
            await expect(page.locator('#art-publish-header')).toHaveAttribute('title', '送信');
            await expect(page.locator('#art-publish-header')).toHaveAttribute('aria-label', '送信');
            await expect(canvas(page).locator('.art-cv-ins-btn').first()).toHaveText('ここに追加');
            await expect(page.locator('#art-needs')).toBeHidden();
            await openMenu(page);
            expect(await menuTexts(page)).toEqual(['表示幅を切り替えて見る', '複製', '削除']);
        });
    });
}

// イシュー#1076: 390 で記事が画面の下端まで出て、送り切った時は末尾の口の下に空きが残る。閉じた引き出しの影は見えない
test.describe('390 の下端 (イシュー#1076)', () => {
    test.use({ viewport: { width: 390, height: 844 } });
    test('記事の列が画面の下端まで届き、閉じた引き出しに影が無い・開くと影が在り、閉じ終わると消える', async ({ page }) => {
        await boot(page, FIN, undefined, '長い本文です。\n\n'.repeat(40)); // 画面より長い記事
        await openCard(page, 'p1');
        await expect(canvas(page).locator('.art-cv-more').first()).toBeVisible();
        const drawer = page.locator('#art-drawer');
        const gap = () => page.evaluate(() => innerHeight - document.querySelector('#art-edit-view .art-col').getBoundingClientRect().bottom);
        await expect.poll(async () => Math.abs(await gap())).toBeLessThanOrEqual(0.5);
        await expect(drawer).toHaveCSS('box-shadow', 'none');
        // 送り切ると、記事の面の下に 1.85rem (29.6px) の空きが残る
        const rest = () => page.evaluate(() => {
            const c = document.querySelector('#art-edit-view .art-col'); c.scrollTop = c.scrollHeight;
            return innerHeight - document.getElementById('art-canvas-frame').getBoundingClientRect().bottom;
        });
        await expect.poll(rest).toBeGreaterThanOrEqual(29);
        // 本を足す → 引き出しが開く (影が在る)
        await addBlock(page, 'book');
        await expect(drawer).toHaveClass(/is-open/);
        await waitForArtSheetSettled(page);
        await expect(drawer).toHaveCSS('box-shadow', 'rgba(0, 0, 0, 0.18) 0px -6px 20px 0px');
        // 閉じる → 滑り終わると影も消える
        await page.locator('#art-sheet-close').click();
        await expect(drawer).not.toHaveClass(/is-open/);
        await expect.poll(() => drawer.evaluate((e) => Math.round(e.getBoundingClientRect().top - innerHeight))).toBe(0);
        await expect(drawer).toHaveCSS('box-shadow', 'none');
    });

    // 高さに端数が在ると、閉じた引き出しの上の罫線が丸めで画面の最下端に1画素残っていた
    test('閉じた引き出しは、高さに端数が在っても画面の最下端に線を残さない・開いた瞬間から字を打て、戻る／進むでも出入りする', async ({ page }) => {
        await boot(page, FIN, undefined, '長い本文です。\n\n'.repeat(40));
        await openCard(page, 'p1');
        await expect(canvas(page).locator('.art-cv-more').first()).toBeVisible();
        const drawer = page.locator('#art-drawer');
        await addBlock(page, 'book');
        await waitForArtSheetSettled(page);
        await page.locator('#art-sheet-close').click();
        await expect(drawer).toBeHidden();
        // 線が残る高さ (端数 .8) にして、画面の最下端の1段を見る＝隣の段と同じ色 (キャンバスの枠は模様なので隠す)
        await page.addStyleTag({ content: '.art-side { height: 240.8px !important; } #art-canvas-frame { visibility: hidden; }' });
        const rows = async () => {
            const png = (await page.screenshot({ clip: { x: 0, y: 840, width: 390, height: 4 } })).toString('base64');
            return page.evaluate(async (b) => {
                const i = new Image(); i.src = 'data:image/png;base64,' + b; await i.decode();
                const c = document.createElement('canvas'); c.width = i.width; c.height = i.height;
                const x = c.getContext('2d'); x.drawImage(i, 0, 0);
                return [...Array(i.height).keys()].map((y) => x.getImageData(i.width / 2, y, 1, 1).data.join());
            }, png);
        };
        expect(new Set(await rows()).size).toBe(1);
        // 開いた瞬間 (滑り終わる前) から検索の欄に入れる
        const focused = await page.evaluate(() => { document.querySelector('#art-blocks .art-book-pick').click(); const i = document.querySelector('#art-drawer input'); i.focus(); return document.activeElement === i; });
        expect(focused).toBe(true);
        await waitForArtSheetSettled(page);
        await page.goBack();
        await expect(drawer).toBeHidden();
        await page.goForward();
        await expect(drawer).toHaveClass(/is-open/);
        await expect(drawer).toBeVisible();
    });
});

// 別の端末の変更は「この記事を開いた時点に戻す」で消さない (保存先はハブの模擬・送信がぶつかって合わせが動く本物の道)
test('この記事を開いた時点に戻す: 開いている間に別の端末の変更が合わさっていたら、その変更は残し、この端末で変えた所だけ戻す', async ({ page }) => {
    test.setTimeout(90_000);
    const ART = ARTICLES_PATH; const T0 = '2026-11-01T00:00:00.000Z';
    const hub = createHubStateForTest();
    seedHubDataForTest(hub);
    const put = (json) => { hub.seq += 1; hub.files.set(ART, { content: JSON.stringify(json), etag: `"v${hub.seq}"` }); };
    const saved = () => JSON.parse(hub.files.get(ART).content).articles.find((a) => a.id === 'art1');
    put({ articles: [{ id: 'art1', slug: 'art1', title: '元の題', tags: [], blocks: [{ id: 'b1', type: 'text', markdown: '元の文' }], createdAt: T0, updatedAt: T0 }] });
    await seedHubLoginForTest(page, hub, { method: 'hub' });
    await mockHubForTest(page, hub);
    await page.addInitScript(() => localStorage.setItem('bookshelf.flag.artFinish', '1'));
    await bootAppForTest(page);
    await waitForHubStartupForTest(page);
    const open = async () => {
        await page.evaluate(() => { location.hash = '#/publish/art1'; });
        await waitForArtDraft(page);
        await expect.poll(async () => (await getArtDraft(page)).id).toBe('art1');
        await expect(canvas(page).locator('.art-cv-more').first()).toBeVisible();
    };
    await open();
    // 別の端末が文を足して保存 → この端末は題を変えて保存 (ぶつかって合わさる)
    const cur = JSON.parse(hub.files.get(ART).content);
    cur.articles[0].blocks.push({ id: 'b2', type: 'text', markdown: '別の端末の文' });
    cur.articles[0].updatedAt = '2026-11-02T00:00:00.000Z';
    put(cur);
    await typeTitle(page, 'この端末の題');
    await flushArtSaveAndRemote(page);
    await expect.poll(() => saved().title).toBe('この端末の題');
    expect(saved().blocks.map((b) => b.markdown)).toEqual(['元の文', '別の端末の文']);
    await revert(page);
    await flushArtSaveAndRemote(page);
    await expect.poll(() => saved().title).toBe('元の題');
    expect(saved().blocks.map((b) => b.markdown)).toEqual(['元の文', '別の端末の文']);
    await page.reload();
    await waitForHubStartupForTest(page);
    await open();
    await expect(page.locator('#art-title-text')).toHaveText('元の題');
    await expect(canvas(page).locator('body')).toContainText('別の端末の文');
});
