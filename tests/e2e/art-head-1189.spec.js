// イシュー#1189: 記事を書く画面の帯 (高さ52・「←」と「…」・保存の状態と「あと n つ」が切れない)、記事の一覧の「←」の位置、
// 「この記事を開いた時点（HH:MM）に戻す」、別の記事は一番上から、保存できない間の「閉じる」の確認。
// 座標は同じ実行の相手 (本棚管理の「←」・帯の箱) と比べる。1280・390・360 で流す。
import { test, expect } from './helpers/test-base.js';
import { bootAppForTest } from './helpers/gate-setup.js';
import { createHubStateForTest, seedHubDataForTest, seedHubLoginForTest, mockHubForTest, waitForHubStartupForTest, failHubWritesForTest, HUB_BASE } from './helpers/gate-hub.js';
import { prepareOfflineForTest, goOfflineForTest, goOnlineForTest } from './helpers/gate-network.js';
import { canvas, getArtDraft } from './helpers/art-editor.js';

const ART = 'private/publish/articles.json';
const T0 = '2026-11-01T00:00:00.000Z';
const LONG = '長い題の見本として、この記事では今年読んだ本の中から特に心に残った物を並べて書きます'.repeat(3);
const para = (n) => Array.from({ length: n }, (_, i) => `${i + 1}段落目の文章です。`).join('\n\n');
const SHELF = { internalId: 'shx1189', slug: 'shx1189', name: '試しの本棚1189', parent: 'fixall001' };

async function boot(page, context) {
    const hub = createHubStateForTest();
    seedHubDataForTest(hub);
    const put = (path, d) => { hub.seq += 1; hub.files.set(path, { content: JSON.stringify(d), etag: `"v${hub.seq}"` }); };
    const mk = (id, title) => ({ id, slug: id, title, status: 'draft', tags: [], createdAt: T0, updatedAt: T0, blocks: [{ id: 't-' + id, type: 'text', markdown: para(60) }] });
    const all = JSON.parse(hub.files.get('private/bookshelves/all.json').content).books;
    put('private/bookshelves.json', { bookshelves: [{ internalId: 'fixall001', slug: 'all', name: 'すべて', isSpecial: true }, SHELF] });
    put(`private/bookshelves/${SHELF.slug}.json`, { books: all.slice(0, 3) });
    put(ART, { articles: [mk('artA', LONG), mk('artB', '記事B')] });
    await seedHubLoginForTest(page, hub, { method: 'hub', library: false });
    await mockHubForTest(page, hub);
    await prepareOfflineForTest(context, `${HUB_BASE}/**`);
    await bootAppForTest(page);
    await waitForHubStartupForTest(page);
    return { hub, saved: () => JSON.parse(hub.files.get(ART).content).articles };
}
const list = (page) => page.locator('#art-list-view');
const openList = async (page) => { await page.evaluate(() => { location.hash = '#/publish'; }); await expect(list(page)).toBeVisible(); };
async function openCard(page, id) {
    await page.locator(`#art-list .pp-card[data-id="${id}"] .pp-card-art`).click();
    await expect.poll(async () => (await getArtDraft(page))?.id).toBe(id);
    await expect(canvas(page).locator('.article p').first()).toBeVisible();
}
async function typeTitle(page, s) {
    await canvas(page).locator('.article > h1').first().click();
    const inp = canvas(page).locator('input.art-cv-title');
    await inp.fill(s);
}
const rect = (page, sel) => page.locator(sel).evaluate((e) => { const r = e.getBoundingClientRect(); return { l: r.left, t: r.top, r: r.right, b: r.bottom, w: r.width, h: r.height }; });
// 帯の中の見えている字が、切れず・箱からはみ出さず・重ならない
const headBad = (page) => page.evaluate(() => {
    const hd = document.querySelector('#art-edit-view .art-hd').getBoundingClientRect();
    const out = [];
    const vis = ['#art-back', '#art-title-text', '#art-save-status', '#art-needs', '#art-save-retry', '#art-publish-header', '#art-more-btn'].map((s) => document.querySelector(s)).filter((e) => e.getClientRects().length && e.getBoundingClientRect().width > 0);
    const rs = vis.map((e) => ({ id: e.id, r: e.getBoundingClientRect() }));
    for (const e of vis) if (['art-save-status', 'art-needs'].includes(e.id) && (e.scrollWidth > e.clientWidth + 1 || getComputedStyle(e).textOverflow === 'ellipsis')) out.push(`切れる ${e.id}`);
    for (const { id, r } of rs) if (r.top < hd.top - 0.5 || r.bottom > hd.bottom + 0.5 || r.left < hd.left - 8.5 || r.right > hd.right + 0.5) out.push(`はみ出す ${id}`);
    for (let i = 0; i < rs.length; i++) for (let j = i + 1; j < rs.length; j++) { const [a, b] = [rs[i].r, rs[j].r]; if (Math.min(a.right, b.right) - Math.max(a.left, b.left) > 0.5 && Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 0.5) out.push(`重なる ${rs[i].id} ${rs[j].id}`); }
    return out;
});
// 押せる範囲: 箱の外側へ3px 出た所でも自分に当たる (36＋両側4＝44)
const reach = (page, sel) => page.locator(sel).evaluate((e) => { const r = e.getBoundingClientRect(); const own = (x, y) => { const h = document.elementFromPoint(x, y); return h === e || e.contains(h); }; const [cx, cy] = [r.left + r.width / 2, r.top + r.height / 2]; return [own(r.left - 3, cy), own(r.right + 3, cy), own(cx, r.top - 3), own(cx, r.bottom + 3)]; });
const box = (page) => page.locator('.cfm-overlay');
const draftTitle = (page, id) => page.evaluate((i) => { const d = JSON.parse(localStorage.getItem('bookshelf_art_draft_' + i) || 'null'); return d && d.draft.title; }, id);
// 端末の空きが無い (記事の下書きだけ書けない)
const noSpace = (page) => page.evaluate(() => { const f = Storage.prototype.setItem; Storage.prototype.setItem = function (k, v) { if (String(k).startsWith('bookshelf_art_draft_')) throw new DOMException('full', 'QuotaExceededError'); return f.call(this, k, v); }; });

const KEEP = '書いた内容はこの端末に残ります。';
const LATER = '通信が戻ると、もう一度保存します。';
const LOST = '閉じると、書いた内容が失われます。';

for (const w of [1280, 390, 360]) {
    test.describe(`幅 ${w}`, () => {
        test.use({ viewport: { width: w, height: 800 }, hasTouch: w < 600 });
        const phone = w < 600;

        test('帯は高さ52・「←」と「…」は36・長い題でも保存の状態と「あと n つ」が切れない', async ({ page, context }) => {
            await boot(page, context);
            await page.evaluate(() => { location.hash = '#/shelves'; });
            await expect(page.locator('#shelves-page')).toBeVisible();
            const ref = phone ? await rect(page, '#shelves-page-back') : null;
            await openList(page);
            const lb = await rect(page, '#publish-pages-close');
            if (ref) { expect(lb.l).toBeCloseTo(ref.l, 0); expect(Math.abs(lb.t - ref.t)).toBeLessThanOrEqual(0.5); }
            await openCard(page, 'artA');
            const hd = await rect(page, '#art-edit-view .art-hd');
            expect([hd.t, hd.h]).toEqual([0, 52]);
            for (const s of ['#art-back', '#art-more-btn']) {
                const r = await rect(page, s);
                expect([r.w, r.h, r.t + r.h / 2]).toEqual([36, 36, 26]);
                expect(await reach(page, s)).toEqual([true, true, true, true]);
            }
            const icon = await rect(page, '#art-back svg');
            expect([icon.w, icon.h]).toEqual([20, 20]);
            if (ref) { expect((await rect(page, '#art-back')).l).toBeCloseTo(ref.l, 0); expect(icon.l).toBeCloseTo(16, 0); }
            // 題だけが縮む
            expect(await page.locator('#art-title-text').evaluate((e) => e.scrollWidth > e.clientWidth)).toBe(true);
            const st = page.locator('#art-save-status');
            const needs = page.locator('#art-needs');
            if (w === 1280) { await expect(st).toHaveText(/✓ 保存済み \d{1,2}:\d{2}/); await expect(needs).toHaveText('あと1つ：本'); await expect(st).toBeVisible(); }
            if (w === 390) { await expect(st).toBeVisible(); expect(await st.evaluate((e) => e.innerText.trim())).toBe('保存済み'); await expect(needs).toHaveText('あと1つ'); }
            if (w === 360) { await expect(st).toBeHidden(); await expect(needs).toHaveText('あと1つ'); }
            expect(await needs.evaluate((e) => getComputedStyle(e, '::before').content)).toBe(w === 360 ? 'none' : '"・"'); // 並ぶ時だけ「・」でつなぐ
            await expect(needs).toBeVisible();
            expect(await headBad(page)).toEqual([]);
            if (phone) { const [t, n] = [await rect(page, '#art-title-text'), await rect(page, '#art-needs')]; expect(n.t).toBeGreaterThanOrEqual(t.b - 0.5); }
            // 変えた直後は「保存中…」。360 は「あと n つ」と順に出す
            await typeTitle(page, LONG + 'の続き');
            await expect(st).toHaveText('保存中…');
            await expect(st).toBeVisible();
            if (w === 360) await expect(needs).toBeHidden(); else await expect(needs).toBeVisible();
            expect(await headBad(page)).toEqual([]);
            await expect(needs).toBeVisible({ timeout: 15000 });
        });

        test('別の記事は一番上から出る', async ({ page, context }) => {
            await boot(page, context);
            await openList(page);
            await openCard(page, 'artA');
            const tops = () => page.evaluate(() => { let n = 0; for (let e = document.getElementById('art-canvas-frame'); e; e = e.parentElement) n += e.scrollTop; return n + document.getElementById('art-canvas-frame').contentDocument.scrollingElement.scrollTop; });
            await expect.poll(async () => { // 絵の高さが決まってから送る
                await page.evaluate(() => { for (let e = document.getElementById('art-canvas-frame'); e; e = e.parentElement) if (e.scrollHeight > e.clientHeight + 200) { e.scrollTop = 600; break; } });
                return tops();
            }).toBeGreaterThan(300);
            await page.locator('#art-back').click();
            await expect(list(page)).toBeVisible();
            await openCard(page, 'artB');
            await expect(canvas(page).locator('.article > h1')).toHaveText('記事B');
            expect(await tops()).toBe(0);
            await expect(canvas(page).locator('.article > h1')).toBeInViewport();
        });

        test('「…」の戻すの字に、この記事を開いた時刻が出る', async ({ page, context }) => {
            await boot(page, context);
            const now = () => page.evaluate(() => { const d = new Date(); return [d.getHours(), d.getMinutes()].map((n) => String(n).padStart(2, '0')).join(':'); });
            await openList(page);
            const from = await now();
            await openCard(page, 'artB');
            const to = await now();
            await typeTitle(page, '変えた題');
            await page.locator('#art-more-btn').click();
            const at = /^この記事を開いた時点（(\d\d:\d\d)）に戻す$/.exec((await page.locator('#art-revert').innerText()).trim());
            expect([from, to]).toContain(at && at[1]);
            await page.locator('#art-revert').click();
            await expect(box(page)).toContainText(`この記事を開いた時点（${at[1]}）に戻す`);
            await page.locator('.cfm-ok').click();
            await expect(page.locator('.toast-message', { hasText: `この記事を開いた時点（${at[1]}）に戻しました。` })).toBeVisible();
            await expect(page.locator('#art-title-text')).toHaveText('記事B');
        });

        // 失敗の種類ごと: 何が出るか・閉じた後に下書きが残るか・後で送られるか
        for (const c of [
            { name: '通信が切れた', fail: (x) => goOfflineForTest(x.context), back: (x) => goOnlineForTest(x.context), has: [KEEP, LATER], not: [LOST], kept: true, sent: true },
            { name: 'サーバが断った (500)', fail: (x) => failHubWritesForTest(x.hub), has: [KEEP], not: [LATER, LOST], kept: true },
            { name: 'ログインが切れた (401)', fail: (x) => failHubWritesForTest(x.hub, undefined, { status: 401 }), has: [KEEP], not: [LATER, LOST], kept: true },
            { name: '別の端末の直しと続けてぶつかった', fail: (x) => x.page.route('**/data/**', (r) => { // 送るたびに、先に別の端末が書く
                const q = r.request();
                if (q.method() !== 'GET' && (q.url().includes('articles.json') || (q.postData() || '').includes(ART))) { const f = x.hub.files.get(ART); const d = JSON.parse(f.content); d.articles[0].tags = [`別${x.hub.seq}`]; x.hub.seq += 1; x.hub.files.set(ART, { content: JSON.stringify(d), etag: `"v${x.hub.seq}"` }); }
                return r.fallback();
            }), has: [KEEP], not: [LATER, LOST], kept: true },
            { name: '通信が切れて、端末にも書けない', fail: async (x) => { await noSpace(x.page); await goOfflineForTest(x.context); }, has: [LOST], not: [KEEP, LATER], kept: false },
        ]) {
            test(`保存できない間の「←」: ${c.name} → 確認の箱から閉じられる`, async ({ page, context }) => {
                const { hub, saved } = await boot(page, context);
                await openList(page);
                await openCard(page, 'artB');
                await c.fail({ page, context, hub });
                await typeTitle(page, '書いた題');
                await page.locator('#art-back').click();
                await expect(box(page)).toContainText('保存できていません', { timeout: 20000 });
                for (const t of c.has) await expect(box(page)).toContainText(t);
                for (const t of c.not) await expect(box(page)).not.toContainText(t);
                expect((await box(page).locator('button').allInnerTexts()).map((t) => t.trim())).toEqual(['キャンセル', '閉じる']);
                // ［キャンセル］はとどまる。失敗の字と［もう一度保存］は帯に収まる
                await page.locator('.cfm-cancel').click();
                await expect(box(page)).toHaveCount(0);
                await expect(page.locator('#art-edit-view')).toBeVisible();
                await expect(page.locator('#art-save-retry')).toBeVisible();
                expect(await headBad(page)).toEqual([]);
                await page.locator('#art-back').click();
                await page.locator('.cfm-ok').click({ timeout: 20000 });
                await expect(list(page)).toBeVisible();
                expect(await draftTitle(page, 'artB')).toBe(c.kept ? '書いた題' : null);
                expect(saved().find((a) => a.id === 'artB').title).toBe('記事B');
                if (c.sent) { // 閉じた後も、通信が戻ると送り直す
                    await c.back({ context });
                    await expect.poll(() => saved().find((a) => a.id === 'artB').title, { timeout: 20000 }).toBe('書いた題');
                    await expect.poll(() => draftTitle(page, 'artB')).toBe(null);
                }
            });
        }

        test('保存できない間の「戻る」も同じ箱。［キャンセル］でとどまり、もう一度戻って［閉じる］で一覧へ出る', async ({ page, context }) => {
            await boot(page, context);
            await openList(page);
            await openCard(page, 'artB');
            await goOfflineForTest(context);
            await typeTitle(page, '書いた題');
            await page.evaluate(() => history.back());
            await expect(box(page)).toContainText('保存できていません', { timeout: 20000 });
            await page.locator('.cfm-cancel').click();
            await expect(box(page)).toHaveCount(0);
            await expect(page.locator('#art-edit-view')).toBeVisible();
            await expect.poll(() => page.evaluate(() => location.hash)).toBe('#/publish/artB');
            await page.evaluate(() => history.back());
            await page.locator('.cfm-ok').click({ timeout: 20000 });
            await expect(list(page)).toBeVisible();
            await expect.poll(() => page.evaluate(() => location.hash)).toBe('#/publish');
            expect(await draftTitle(page, 'artB')).toBe('書いた題');
        });

        test('本棚から書き始めた記事は、［閉じる］でその本棚へ帰る', async ({ page, context }) => {
            await boot(page, context);
            await page.evaluate((s) => { location.hash = '#/bookshelf/' + s; }, SHELF.slug);
            await expect(page.locator('#current-bookshelf-title')).toContainText(SHELF.name);
            await page.locator('#shelf-more').click();
            await page.getByRole('menuitem', { name: 'この本棚の記事を作成' }).click();
            await expect(page.locator('#art-edit-view')).toBeVisible({ timeout: 20000 });
            await expect(canvas(page).locator('.article > h1').first()).toBeVisible();
            await goOfflineForTest(context);
            await typeTitle(page, '本棚から書いた題');
            await page.locator('#art-back').click();
            await expect(box(page)).toContainText(KEEP, { timeout: 20000 });
            await page.locator('.cfm-ok').click();
            await expect(page.locator('#publish-pages-modal')).not.toHaveClass(/show/);
            await expect(page.locator('#current-bookshelf-title')).toContainText(SHELF.name);
        });
    });
}

test('パソコンの Esc は今までどおり: 1回目はとどまり、失敗が出ている間の2回目で箱なしで閉じる', async ({ page, context }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await boot(page, context);
    await openList(page);
    await openCard(page, 'artB');
    await goOfflineForTest(context);
    await typeTitle(page, '書いた題');
    await page.locator('#art-more-btn').focus();
    await page.keyboard.press('Escape');
    await expect(page.locator('#art-save-status')).toHaveClass(/is-error/, { timeout: 20000 });
    await expect(box(page)).toHaveCount(0);
    await page.keyboard.press('Escape');
    await expect(page.locator('#publish-pages-modal')).not.toHaveClass(/show/);
    expect(await draftTitle(page, 'artB')).toBe('書いた題');
});

test('別の箱が先に出ている時は、「保存できていません」を重ねず、その場にとどまる', async ({ page, context }) => {
    await page.setViewportSize({ width: 390, height: 800 });
    const { hub } = await boot(page, context);
    await openList(page);
    await openCard(page, 'artB');
    failHubWritesForTest(hub);
    let go; const held = new Promise((r) => { go = r; }); let seen = 0;
    await page.route('**/data/**', async (r) => { if (r.request().method() !== 'GET') { seen += 1; await held; } return r.fallback(); });
    await typeTitle(page, '書いた題');
    await page.locator('#art-back').click();
    await expect.poll(() => seen).toBeGreaterThan(0);
    await page.evaluate(() => { window.confirmDialog({ title: '先に出た箱', message: '選んでください。' }); });
    go();
    await expect(page.locator('#art-save-status')).toHaveClass(/is-error/, { timeout: 20000 });
    await expect(box(page)).toHaveCount(1);
    await expect(box(page)).toContainText('先に出た箱');
    await expect(page.locator('#art-edit-view')).toBeVisible();
});
