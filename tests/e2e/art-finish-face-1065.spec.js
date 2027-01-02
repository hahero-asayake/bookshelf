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
    await expect(page.locator('#art-pub-title-text')).toHaveText('仕上げと送信');
    await expect.poll(() => page.locator('#art-fin-frame').getAttribute('data-look')).not.toBeNull(); // 出る姿が描けた
};
// p1 に本を1冊入れて、push を止める物が無い記事にする (タグは付けない＝確認が残る)
const giveBook = (page) => page.evaluate(() => { const st = window.bookshelf.publishArticleStore; const a = st.articles().find((x) => x.id === 'p1'); a.blocks.push({ id: 'bk1', type: 'book', asin: 'B000000001', show: { shortMemo: true, rating: true } }); });
// 出る姿の題・4行・［pushする］の、画面の中での場所 (hit＝真ん中を押すとその物に当たる)
const faceRects = (page) => page.evaluate(() => {
    const frame = document.getElementById('art-fin-frame');
    const f = frame.getBoundingClientRect();
    const h = frame.contentDocument.querySelector('h1').getBoundingClientRect();
    const at = (x, y) => document.elementFromPoint(x, y);
    const out = [{ id: '題', top: f.top + h.top, bottom: f.top + h.bottom, hit: at(f.left + h.left + 20, f.top + (h.top + h.bottom) / 2) === frame }];
    for (const id of ['#art-look-btn', '#art-tag-row', '#art-fin-ad-row', '#art-pub-target-change', '#art-pub-go']) {
        const el = document.querySelector(id); const r = el.getBoundingClientRect(); const t = at((r.left + r.right) / 2, (r.top + r.bottom) / 2);
        out.push({ id, top: r.top, bottom: r.bottom, hit: !!t && el.contains(t) });
    }
    return out;
});
const frameText = (page) => page.frameLocator('#art-fin-frame').locator('body');

for (const vp of [{ name: 'PC 1280', width: 1280, height: 800 }, { name: 'スマホ 390', width: 390, height: 844 }]) {
    test.describe(`「仕上げと送信」の面 (イシュー#1065 artFinish・${vp.name})`, () => {
        test.use({ viewport: { width: vp.width, height: vp.height } });

        test('足りない物が在る時は［送信する］が押せず、理由が見える。行を押すとエディタへ戻る', async ({ page }) => {
            await boot(page, FIN);
            await openCard(page, 'd1');
            await expect(view(page)).toBeVisible();
            await page.locator('#art-publish-header').click();
            await expect(face(page)).toBeVisible();
            await expect(page.locator('#art-fin-note')).toHaveText('ここで変えた事は、送信しなくても残ります。');
            await expect(page.locator('#art-pub-go')).toBeDisabled();
            await expect(page.locator('#art-pub-check-sum')).toContainText('送信できません。あと1つ：本');
            const row = page.locator('.art-pub-check-row[data-check="books"]');
            await expect(row).toBeVisible();
            await expect(row).toContainText('本がありません');
            await row.click();
            await expect(face(page)).toBeHidden();
            await expect(view(page)).toBeVisible();
        });

        test('見た目を替えると出る姿がその場で変わり、送信せずに戻っても残る。選ぶ間も出る姿が見える', async ({ page }) => {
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
            if (vp.width <= 900) {
                for (const gone of ['#art-pub-check', '#art-look-btn', '#art-tag-row', '#art-pub-go']) await expect(page.locator(gone)).toBeHidden();
                // 出る姿の頭 (題) が、選ぶ画面に隠れず見えている
                const h1 = await page.frameLocator('#art-fin-frame').locator('h1').first().boundingBox();
                expect(h1.y).toBeGreaterThan(pv.y - 1);
                expect(h1.y + h1.height).toBeLessThan(panel.y);
            }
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

        test('タグは面の行から付け、× で面へ戻る。送信せずにエディタへ戻っても残る。Esc は上の段だけ閉じる', async ({ page }) => {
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
            // 390 は数だけ＝名前の全部は title で見る
            await expect(page.locator('#art-needs')).toContainText('あと2つ');
            await expect(page.locator('#art-needs')).toHaveAttribute('title', /ユーザー名/);
            await page.locator('#art-publish-header').click();
            await expect(face(page)).toBeVisible();
            await expect(page.locator('#art-pub-go')).toBeDisabled();
            const row = page.locator('.art-pub-check-row[data-check="username"]');
            await expect(row).toContainText('URLに使うユーザー名がまだです');
            await row.click();
            await expect(page.locator('#settings-modal')).toBeVisible();
            await expect(face(page)).toBeHidden();
        });

        test('push すると同じ面が「送信しました」に変わり、記事の URL が上に出る。［一覧へ］で一覧へ帰る', async ({ page }) => {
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
            const inp = canvas(page).locator('.art-cv-title');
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
            await page.locator('#art-fin-ad-row').click();
            await expect(page.locator('#art-fin-ad-first')).toBeVisible(); // 無料プランの確かめは止める物に入れず、広告の1枚で先に知らせる
            await page.locator('#art-ad-sheet-done').click();
            await expect(page.locator('#art-pub-go')).toBeEnabled();
            await page.locator('#art-pub-go').click();
            await page.getByRole('button', { name: '同意して送信' }).click();
            await expect(page.locator('#art-pub-done')).toBeVisible({ timeout: 15000 });
            await expect(page.locator('#art-pub-title-text')).toHaveText('送信しました');
            await expect(page.locator('#art-pub-url')).toHaveText(/^https:\/\/bookshelf\.asayake\.org\/hahero\/[^/]+\/$/);
            await expect(page.locator('#art-pub-url')).toBeInViewport();
            await expect(page.locator('#art-fin-admin a')).toBeVisible();
            await expect(page.locator('#art-pub-go')).toBeHidden(); // push の後の主のボタンは［一覧へ］
            await expect(page.locator('#art-fin-to-list')).toHaveClass(/btn-primary/);
            // push の後に残すのは、記事の URL・管理画面の案内・［一覧へ］と出る姿だけ
            await expect(page.locator('#art-fin-frame')).toBeVisible();
            for (const gone of ['#art-pub-check', '#art-look-btn', '#art-tag-row', '#art-fin-ad-row', '#art-pub-target-change']) await expect(page.locator(gone)).toBeHidden();
            // URL は出る姿より上
            const y = async (sel) => (await page.locator(sel).boundingBox()).y;
            if (vp.width <= 900) expect(await y('#art-pub-done')).toBeLessThan(await y('#art-fin-pv'));
            await page.locator('#art-fin-to-list').click();
            await expect(face(page)).toBeHidden();
            await expect(page.locator('#art-list-view')).toBeVisible();
            await expect(page.locator('#art-list .pp-card')).toHaveCount(1);
        });

        test('4行のアイコンは、足りない物が在る時も無い時も push に失敗した後も出ている。足りない物の行だけ右に › が付く', async ({ page }) => {
            const hub = createHubStateForTest();
            seedHubDataForTest(hub);
            const withBook = sampleArticles();
            withBook[0].blocks.push({ id: 'bk1', type: 'book', asin: JSON.parse(hub.files.get('private/library.json').content).books[0].asin, show: { shortMemo: true, rating: true } });
            hub.seq += 1;
            hub.files.set(ARTICLES_PATH, { content: JSON.stringify({ articles: withBook }), etag: `"v${hub.seq}"` });
            await seedHubLoginForTest(page, hub, { method: 'hub', library: false });
            await mockHubForTest(page, hub);
            await page.route((u) => u.pathname === '/publish', (r) => (r.request().method() === 'POST'
                ? r.fulfill({ status: 500, headers: { 'access-control-allow-origin': '*' }, contentType: 'application/json', body: '{"error":"internal"}' }) : r.fallback()));
            await bootAppForTest(page);
            await waitForHubStartupForTest(page);
            // 行ごとに、名前の左のアイコンと右の › が絵になっていて、同じ位置に並ぶ
            const same = async () => {
                const v = await page.locator('#art-fin-rows .art-tag-row').evaluateAll((rows) => rows.map((r) => [...r.querySelectorAll(':scope > .h-icon')].map((i) => {
                    const svg = i.querySelector('svg'); const b = svg ? svg.getBoundingClientRect() : { width: 0, x: 0 };
                    return `${i === r.firstElementChild ? '左' : '右'}:${Math.round(b.x)}:${b.width > 0 && svg.childElementCount > 0}`;
                }).join(' ')));
                expect(v).toHaveLength(4);
                expect(v[0]).toMatch(/^左:\d+:true 右:\d+:true$/);
                expect(new Set(v).size, v.join(' / ')).toBe(1);
            };
            await page.evaluate(() => window.bookshelf.openPublishPagesModal());
            await openCard(page, 'd1'); // 足りない物が在る
            await openFace(page);
            await expect(page.locator('#art-pub-check-sum')).toContainText('送信できません');
            await same();
            for (const k of ['books', 'tags']) await expect(page.locator(`.art-pub-check-row[data-check="${k}"] .art-pub-check-go svg`)).toBeVisible();
            await page.locator('.art-fin-ok > summary').click();
            await expect(page.locator('.art-pub-check-row[data-check="title"]')).toBeVisible();
            await expect(page.locator('.art-fin-ok .art-pub-check-go')).toHaveCount(0); // そろっている物には付けない
            await page.locator('#art-pub-close').click();
            await page.goBack();
            await openCard(page, 'p1'); // 足りない物が無い
            await openFace(page);
            await expect(page.locator('#art-pub-go')).toBeEnabled();
            await same();
            await page.locator('#art-pub-go').click();
            await page.getByRole('button', { name: '同意して送信' }).click();
            await expect(page.locator('.toast-error').first()).toBeVisible({ timeout: 20000 });
            await expect(face(page)).toBeVisible();
            await expect(page.locator('#art-pub-title-text')).toHaveText('仕上げと送信');
            await same();
        });

        test('面の押せる物は 44px 以上で、横にはみ出さない', async ({ page }) => {
            await boot(page, FIN);
            await openCard(page, 'p1');
            await openFace(page);
            const bad = await page.evaluate(() => {
                const out = [];
                const m = document.getElementById('art-publish-modal');
                const pc = window.innerWidth > 900 ? '#art-fin-w-pc, ' : ''; // ［PC幅］は 900px 以下では出さない (イシュー#1210)
                m.querySelectorAll(pc + '#art-pub-close, #art-fin-w-sp, #art-fin-w-ogp, #art-look-btn, #art-tag-row, #art-fin-ad-row, #art-pub-target-change, #art-pub-check-sum, #art-pub-go').forEach((el) => {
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

        test('足りない物が無い記事は、送らずに 題・4行・［送信する］が1画面に入り、重ならない', async ({ page }) => {
            await boot(page, FIN);
            await giveBook(page);
            for (const h of vp.width <= 900 ? [vp.height, 664] : [vp.height]) {
                await page.setViewportSize({ width: vp.width, height: h });
                await openCard(page, 'p1');
                await openFace(page);
                await expect(page.locator('#art-pub-check-sum')).toContainText('足りない物はありません（確認が');
                await expect(page.locator('#art-pub-check-list')).toBeHidden(); // 1行に畳む
                const rects = await faceRects(page);
                expect(rects.map((r) => r.id)).toEqual(['題', '#art-look-btn', '#art-tag-row', '#art-fin-ad-row', '#art-pub-target-change', '#art-pub-go']);
                let prev = 0;
                for (const r of rects) {
                    if (vp.width <= 900 || r.id !== '題') { expect(r.top, `${r.id} が上の物と重なる (高さ ${h})`).toBeGreaterThanOrEqual(prev - 0.5); prev = r.bottom; }
                    expect(r.bottom, `${r.id} が画面の外 (高さ ${h})`).toBeLessThanOrEqual(h);
                    expect(r.hit, `${r.id} の真ん中に別の物が重なる (高さ ${h})`).toBe(true);
                }
                expect(new Set(rects.slice(1, 5).map((r) => Math.round(r.bottom - r.top))).size).toBe(1); // 4行の高さがそろう
                // 4行とも今の値が出ていて、切れていない
                const vals = await page.locator('#art-fin-rows .art-tag-row-val').evaluateAll((els) => els.map((e) => ({ t: e.textContent, cut: e.scrollWidth > e.clientWidth + 1 })));
                expect(vals).toHaveLength(4);
                for (const v of vals) { expect(v.t).not.toBe(''); expect(v.cut, v.t).toBe(false); }
                await page.locator('#art-pub-check-sum').click(); // 押すと開く
                await expect(page.locator('.art-pub-check-row[data-check="tags"]')).toBeVisible();
                await expect(page.locator('.art-pub-check-row[data-check="title"]')).toBeHidden(); // そろっている行はもう1段の中
                await page.locator('.art-fin-ok > summary').click();
                await expect(page.locator('.art-pub-check-row[data-check="title"]')).toBeVisible();
                await page.locator('#art-pub-close').click();
                await page.goBack();
                await expect(page.locator('#art-list .pp-card[data-id="p1"]')).toBeVisible();
            }
        });

        test('［スマホ幅］は 390 前後、［PC幅］は PC では記事の PC の並び・スマホでは出ない', async ({ page }) => {
            await boot(page, FIN);
            await openCard(page, 'p1');
            await openFace(page);
            const inner = () => page.evaluate(() => { const w = document.getElementById('art-fin-frame').contentWindow; return { w: w.innerWidth, pc: w.matchMedia('(min-width: 641px)').matches }; });
            const sp = await inner();
            expect(Math.abs(sp.w - 390)).toBeLessThanOrEqual(2);
            expect(sp.pc).toBe(false);
            if (page.viewportSize().width <= 900) { // スマホ幅との違いが見えないので出さない (イシュー#1210・欄の幅に収まる事だけ見る)
                await expect(page.locator('#art-fin-w-pc')).toBeHidden();
                const box = await page.locator('#art-fin-pv-box').evaluate((el) => ({ sw: el.scrollWidth, cw: el.clientWidth }));
                expect(box.sw).toBeLessThanOrEqual(box.cw);
                return;
            }
            await page.locator('#art-fin-w-pc').click();
            await expect.poll(async () => (await inner()).pc).toBe(true);
            await page.locator('#art-fin-w-sp').click();
            await expect.poll(async () => (await inner()).w).toBe(sp.w);
        });

        test('出る姿が組めない時は［再試行］が出て、押すと出る', async ({ page }) => {
            await boot(page, FIN);
            await openCard(page, 'p1');
            await openFace(page);
            await expect(page.locator('#art-fin-pv-stall')).toBeHidden();
            await page.evaluate(() => { const g = window.bookshelf.publishArticleGenerator; const real = g.build; window.__failBuild = true; g.build = (...a) => (window.__failBuild ? Promise.reject(new Error('組めない時の模擬')) : real.apply(g, a)); });
            await page.locator('#art-look-btn').click();
            await page.locator('#art-look-sheet [data-look-kind="color"][aria-checked="false"]').first().click();
            await expect(page.locator('#art-fin-pv-stall')).toContainText('出る姿を表示できませんでした');
            await page.locator('#art-look-sheet .art-look-sheet-close').click();
            const before = await page.locator('#art-fin-frame').getAttribute('data-look');
            // 見た目の画面を閉じた後の描き直し (予約) が落ち着くのを待つ。組めるようにしてから押すまでに間が空くと、
            // 予約の描き直しが先に通って［再試行］が自分で消えるので、同じ一息の中で戻して押す
            await page.waitForTimeout(500);
            await expect(page.locator('#art-fin-pv-retry')).toBeVisible();
            await page.evaluate(() => { window.__failBuild = false; document.querySelector('#art-fin-pv-retry').click(); });
            await expect(page.locator('#art-fin-pv-stall')).toBeHidden();
            await expect.poll(() => page.locator('#art-fin-frame').getAttribute('data-look')).not.toBe(before);
        });

        test('面の頭は、←・アイコン・題の縦の中央がそろう', async ({ page }) => {
            await boot(page, FIN);
            await openCard(page, 'p1');
            await openFace(page);
            const mids = await page.evaluate(() => ['#art-pub-close', '#art-pub-close svg', '#art-pub-title .h-icon', '#art-pub-title-text'].map((sel) => { const r = document.querySelector(sel).getBoundingClientRect(); return (r.top + r.bottom) / 2; }));
            expect(Math.max(...mids) - Math.min(...mids)).toBeLessThanOrEqual(1);
        });

        test('送り先が GitHub でリポジトリが未設定なら、「あと n つ」と足りない物に出て、押すと「送り先の設定」が開く', async ({ page }) => {
            await boot(page, FIN, { method: 'local', hub: { username: 'u1065' }, github: { token: 'dummy-for-test' }, publish: { target: 'github' } });
            await giveBook(page);
            await openCard(page, 'p1');
            await expect(page.locator('#art-needs')).toHaveText(vp.width === 390 ? 'あと1つ' : 'あと1つ：リポジトリ');
            await page.locator('#art-publish-header').click();
            await expect(page.locator('#art-pub-check-sum')).toContainText('送信できません。あと1つ：リポジトリ');
            await expect(page.locator('#art-pub-go')).toBeDisabled();
            await page.locator('.art-pub-check-row[data-check="repo"]').click();
            await expect(page.locator('#art-target-sheet')).toBeVisible();
            await expect(page.locator('#publish-repo-select')).toBeFocused();
            await page.keyboard.press('Escape');
            await expect(page.locator('#art-target-sheet')).toBeHidden();
            await expect(face(page)).toBeVisible();
        });
    });
}
