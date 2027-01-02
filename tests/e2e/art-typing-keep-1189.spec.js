// イシュー#1189: 記事を保存先へ送っている間に続きを打ち、その送信が別の端末の直しとぶつかっても、打った字が消えない。
// 順番は、記事の書き込みの応答を止めて作る (時間の待ちでは作らない)。入力は本物の入力欄へ insertText。
// 1280 と 390 の両方・chromium と webkit で流す (webkit だけで出た消え方が在る)。
import { test, expect } from './helpers/test-base.js';
import { bootAppForTest } from './helpers/gate-setup.js';
import { createHubStateForTest, seedHubDataForTest, seedHubLoginForTest, mockHubForTest, waitForHubStartupForTest } from './helpers/gate-hub.js';
import { canvas, editArtBlockViaMenu, flushArtSaveAndRemote, getArtBlocks, getArtDraft, waitForArtTextFsEditor } from './helpers/art-editor.js';

const ART = 'private/publish/articles.json';
const T0 = '2026-11-01T00:00:00.000Z';
const text = (id, markdown) => ({ id, type: 'text', markdown });

async function boot(page) {
    const hub = createHubStateForTest();
    seedHubDataForTest(hub);
    const put = (json) => { hub.seq += 1; hub.files.set(ART, { content: JSON.stringify(json), etag: `"v${hub.seq}"` }); };
    put({ articles: [{ id: 'artA', slug: 'artA', title: '記事A', status: 'draft', tags: [], createdAt: T0, updatedAt: T0, blocks: [text('t1', '一つ目'), text('t2', '二つ目')] }] });
    await seedHubLoginForTest(page, hub, { method: 'hub' });
    await mockHubForTest(page, hub);
    const gate = { hold: null, seen: 0 };
    await page.route('**/data/**', async (route) => {
        const q = route.request();
        if (q.method() !== 'GET' && (q.url().includes('articles.json') || (q.postData() || '').includes('publish/articles.json'))) { gate.seen += 1; if (gate.hold) await gate.hold; }
        return route.fallback();
    });
    await bootAppForTest(page);
    await waitForHubStartupForTest(page);
    const t = {
        page,
        saved: () => JSON.parse(hub.files.get(ART).content).articles,
        otherDevice: (fn) => { const d = JSON.parse(hub.files.get(ART).content); fn(d.articles[0]); put(d); },
        // 今の下書きを送り始め、応答を止めたまま返る。戻り値を呼ぶと応答が返る
        sendAndHold: async () => {
            let go; gate.hold = new Promise((r) => { go = r; }); gate.seen = 0;
            const sent = flushArtSaveAndRemote(page);
            await expect.poll(() => gate.seen).toBeGreaterThan(0);
            return async () => { gate.hold = null; go(); await sent; }; // 送信が済む＝ぶつかって合わさり、送り直した後
        },
        // 残っている保存の予約 (600ms) と送信の予約 (10秒) を、発火の時と同じ口で片付ける
        settle: async () => {
            await flushArtSaveAndRemote(page);
            await expect.poll(() => page.evaluate(() => window.bookshelf.publishArticleStore.hasUnsavedChanges())).toBe(false);
        },
    };
    await open(page);
    return t;
}
async function open(page, id = 'artA') {
    await page.evaluate((i) => { location.hash = '#/publish/' + i; }, id);
    await expect.poll(async () => (await getArtDraft(page))?.id).toBe(id);
    await expect(canvas(page).locator('.article > h1').first()).toBeVisible();
}
async function typeTitle(page, s) {
    const inp = canvas(page).locator('.art-cv-title');
    if (!(await inp.count())) await canvas(page).locator('.article > h1').first().click();
    await inp.evaluate((e) => { e.focus(); e.setSelectionRange(e.value.length, e.value.length); });
    await page.keyboard.insertText(s);
}
async function openFirstText(page) {
    await editArtBlockViaMenu(page, 0);
    await waitForArtTextFsEditor(page);
    // 開いた直後に画面の側がフォーカスを移すことがある＝続けて3回とも欄に居るまで待ってから打つ
    let inField = 0;
    await expect.poll(async () => {
        const had = await page.evaluate(() => { const c = document.querySelector('#art-edit-view .CodeMirror').CodeMirror; const h = c.hasFocus() && c.getInputField() === document.activeElement; if (!h) c.focus(); c.setCursor(c.lastLine(), 999); return h; });
        inField = had ? inField + 1 : 0;
        return inField;
    }, { intervals: [60] }).toBeGreaterThanOrEqual(3);
}
const typeText = async (page, s) => { await page.keyboard.insertText(s); await expect.poll(async () => (await getArtBlocks(page))[0].markdown).toContain(s); };

for (const vp of [{ width: 1280, height: 900 }, { width: 390, height: 844 }]) {
    test.describe(`幅 ${vp.width}`, () => {
        test.use({ viewport: vp });

        test('題の続きを打って「…」を押す: 別の端末が直した文と、打った題の両方が残り、画面にも出る', async ({ page }) => {
            const t = await boot(page);
            t.otherDevice((a) => { a.blocks[1].markdown = '二つ目ヨソ'; });
            await typeTitle(page, 'ダイ');
            const release = await t.sendAndHold();
            await typeTitle(page, 'ツヅキ');
            await page.evaluate(() => { const b = document.getElementById('art-more-btn'); b.focus(); b.click(); });
            await release();
            await t.settle();
            await page.keyboard.press('Escape');
            expect(t.saved()[0].title).toBe('記事Aダイツヅキ');
            expect(t.saved()[0].blocks.map((b) => b.markdown)).toEqual(['一つ目', '二つ目ヨソ']);
            await expect(page.locator('#art-title-text')).toHaveText('記事Aダイツヅキ');
            await expect(canvas(page).locator('.article')).toContainText('二つ目ヨソ');
        });

        test('文章の続きを打って［完了］: 別の端末が直した文と、打った文の両方が残り、画面にも出る', async ({ page }) => {
            const t = await boot(page);
            t.otherDevice((a) => { a.blocks[1].markdown = '二つ目ヨソ'; });
            await openFirstText(page);
            await typeText(page, 'ブン');
            const release = await t.sendAndHold();
            await page.keyboard.insertText('ツヅキ');
            await page.evaluate(() => document.getElementById('art-fs-done').click());
            await release();
            await t.settle();
            expect(t.saved()[0].blocks.map((b) => b.markdown)).toEqual(['一つ目ブンツヅキ', '二つ目ヨソ']);
            await expect(canvas(page).locator('.article')).toContainText('一つ目ブンツヅキ');
            await expect(canvas(page).locator('.article')).toContainText('二つ目ヨソ');
        });

        test('題の続きを打つ間に、同じ題を別の端末も直していて別の版ができた: 打った題が残る', async ({ page }) => {
            const t = await boot(page);
            t.otherDevice((a) => { a.title = 'ヨソの題'; });
            await typeTitle(page, 'ダイ');
            const release = await t.sendAndHold();
            await typeTitle(page, 'ツヅキ');
            await release();
            await t.settle();
            expect(t.saved().map((a) => a.title)).toEqual(['ヨソの題', '記事Aダイツヅキ']);
        });

        test('文章だけを打っていて別の版ができた時は、今までどおり題に「（別の版 …）」が付く', async ({ page }) => {
            const t = await boot(page);
            t.otherDevice((a) => { a.blocks[0].markdown = 'ヨソの文'; });
            await openFirstText(page);
            await typeText(page, 'ブン');
            const release = await t.sendAndHold();
            await page.keyboard.insertText('ツヅキ');
            await page.evaluate(() => document.getElementById('art-fs-done').click());
            await release();
            await t.settle();
            const [a, b] = t.saved();
            expect([a.title, a.blocks[0].markdown]).toEqual(['記事A', 'ヨソの文']);
            expect(b.title).toMatch(/^記事A（別の版 .+）$/);
            expect(b.blocks[0].markdown).toBe('一つ目ブンツヅキ');
            await expect(page.locator('#art-title-text')).toHaveText(b.title);
        });

        if (vp.width > 900) test('つまみに居る間に別の端末の直しが入っても、つまみに居たままで、↑↓ を続けて押せる', async ({ page }) => {
            const t = await boot(page);
            const grip = canvas(page).locator('.art-cv-grip[data-blk-id="t1"]');
            const order = async () => (await getArtBlocks(page)).map((b) => b.id).join(' ');
            t.otherDevice((a) => { a.blocks[1].markdown = '二つ目ヨソ'; });
            await grip.focus();
            await page.keyboard.press('ArrowDown');
            await expect.poll(order).toBe('t2 t1');
            const release = await t.sendAndHold();
            await release();
            await t.settle();
            await expect(canvas(page).locator('.article')).toContainText('二つ目ヨソ');
            await expect(grip).toBeFocused();
            await page.keyboard.press('ArrowUp');
            await expect.poll(order).toBe('t1 t2');
        });
    });
}
