// イシュー#784 step5: 記事のタグの上限 (5個・合計30字・1個10字・半角は0.5字) を、付ける画面と絵 (OGP 版2) の両方で見る。
// art-tag-row-784 (行→画面→付ける/外す・5個・'0'・公開パネルの戻るの段) と art-tag-bulk-784 (まとめて付ける) に無い場面を足す:
// 行の3つの表示・半角21字目/貼り付けが切れる・同じ名前が二重にならない・入りきらない行 (合計・1個10字超)・
// ［完了］/戻る/Esc・保存先の articles.json と再読込・上限を超えた今までの記事・一覧の絵 (layout 版2・タグ5個1行・付けたら作り直す)。
// 保存先は art-tag-bulk-784 と同じく adapter の readJSON/writeJSON を手元の入れ物に差し替える (iPhone 13 の画面)。
import { test, expect } from './helpers/test-base.js';
import { devices } from '@playwright/test';
import { mockSyncReady } from './helpers/sync.js';
import { getArtDraft, enterArtEdit, openArtPublishFace } from './helpers/art-editor.js';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const here = dirname(fileURLToPath(import.meta.url));
const UD = readFileSync(join(here, '../fixtures/fixture-userdata.json'), 'utf-8');
const LIB = readFileSync(join(here, '../fixtures/fixture-library.json'), 'utf-8');
const { defaultBrowserType: _b, ...iphone13 } = devices['iPhone 13'];
test.use(iphone13);
const PATH = 'private/publish/articles.json';
const BASE = Date.UTC(2026, 10, 1, 0, 0, 0);
const art = (n, tags) => ({
    id: 'a0' + n, slug: 'a0' + n, publicId: null, title: '記事0' + n, tags,
    blocks: [{ id: 'b' + n, type: 'text', markdown: '本文' }], theme: { layout: 'book-a-shelf-a', color: 'gold-white' },
    sourceShelfId: null, published: false, createdAt: BASE + n * 60000, updatedAt: BASE + n * 60000, lastBuiltAt: null,
});
const LONG = 'あいうえおかきくけこさ'; // 11字 (1個10字を超える今までのタグ)
const FULL = ['あいうえおか', 'かきくけこさ', 'さしすせそた', 'たちつてとな', 'なにぬねのは']; // 全角30字・5個 (上限いっぱい)
const OVER = ['一', '二', '三', '四', '五', '六']; // 6個 (上限超えの今までの記事)
const THIRTY = ['あいうえおかきくけこ', 'さしすせそたちつてと', 'なにぬねのはひふへほ']; // 合計30字
const seed = () => [art(1, []), art(2, ['小説']), art(3, OVER), art(4, [LONG]), art(5, THIRTY), art(6, FULL)];

async function boot(page, articles = seed()) {
    await page.addInitScript(([u, l]) => {
        localStorage.setItem('virtualBookshelf_userData', u);
        localStorage.setItem('virtualBookshelf_library', l);
        localStorage.setItem('bookshelf_sync', JSON.stringify({ method: 'local' }));
    }, [UD, LIB]);
    await page.goto('index.html');
    await expect.poll(() => page.evaluate(() => !!(window.bookshelf && window.bookshelf.userData))).toBe(true);
    await page.evaluate(([arts, path]) => {
        window.bookshelf.saveUserData = async () => {};
        if (window.HubAuth) window.HubAuth.renderSignInButton = () => {};
        const mem = new Map([[path, { articles: arts }]]);
        window.mem784 = mem;
        const ad = window.bookshelf.storage.adapter;
        ad.readJSON = async (p) => (mem.has(p) ? JSON.parse(JSON.stringify(mem.get(p))) : null);
        window.writes784 = 0;
        ad.writeJSON = async (p, d) => {
            if (p === path) window.writes784++;
            mem.set(p, JSON.parse(JSON.stringify(d)));
        };
    }, [articles, PATH]);
    await mockSyncReady(page, true);
    await page.evaluate(() => window.bookshelf.openPublishPagesModal());
    await expect(page.locator('#art-list-view')).toBeVisible();
}
const savedTags = (page) => page.evaluate((p) => Object.fromEntries((window.mem784.get(p).articles || []).map((a) => [a.id, a.tags])), PATH);
async function openArt(page, id) {
    await page.locator(`#art-list .pp-card[data-id="${id}"] .pp-card-art`).first().click();
    await expect(page.locator('#art-edit-view')).toBeVisible();
    await enterArtEdit(page);
    await expect(page.locator('#art-edit-view')).toHaveAttribute('data-art-mode', 'edit');
    await openArtPublishFace(page); // #1065: タグの行は「仕上げとpush」の面に在る
    await expect(page.locator('#art-tag-row')).toBeVisible();
}
// #1065: 「仕上げとpush」の面 → 書く画面 → 一覧 (戻る1回で1つずつ)
async function backToList(page) {
    await page.goBack();
    await expect(page.locator('#art-publish-modal')).toBeHidden();
    await expect(page.locator('#art-edit-view')).toBeVisible();
    await page.goBack();
    await expect(page.locator('#art-list-view')).toBeVisible();
}
async function openSheet(page) {
    await page.click('#art-tag-row');
    await expect(page.locator('#art-tag-sheet')).toBeVisible();
}
// 絵の入力 (一覧の絵と同じ ogpArgs の1か所) から layout を組む
const layoutOf = (page, id) => page.evaluate((i) => {
    const a = window.bookshelf.publishArticleStore.get(i);
    // 一覧の絵と同じ引数 (送り先も渡す＝記事の絵の下の字が送り先で替わる・#1006)
    const g = window.PublishArticleGenerator.ogpArgs(a, (window.bookshelf.userData || {}).settings || {}, undefined, (((window.SyncConfigManager.load() || {}).publish || {}).target === 'github' ? 'github' : 'hub'));
    const p = window.PublishOgpImage.layout(g.article, g.theme, g.opts);
    return { version: p.version, tags: p.tags, tagPx: p.tagPx, dropped: p.tagsDropped, hash: window.PublishOgpImage.hash(p) };
}, id);
const cachedHash = (page, id) => page.evaluate(async (i) => { const r = await window.PublishOgpCache.shared().get(i); return r ? r.hash : null; }, id);

test('① 「仕上げとpush」のタグの行: タグなし・あり・上限超えの3つの表示、押すとタグを選ぶ画面が開く', async ({ page }) => {
    await boot(page);
    await openArt(page, 'a01');
    await expect(page.locator('#art-tag-row-val')).toHaveText('タグを付ける');
    await expect(page.locator('#art-tag-row-val')).toHaveClass(/is-empty/);
    await expect(page.locator('#art-tag-row-over')).toBeHidden();
    await openSheet(page);
    await expect(page.locator('#art-tag-sheet-count')).toHaveText('0/5個');
    await page.keyboard.press('Escape');
    await expect(page.locator('#art-tag-sheet')).toBeHidden();
    await backToList(page);
    await openArt(page, 'a02');
    await expect(page.locator('#art-tag-row-val')).toHaveText('小説');
    await expect(page.locator('#art-tag-row-over')).toBeHidden();
    await backToList(page);
    await openArt(page, 'a03');
    await expect(page.locator('#art-tag-row-val')).toHaveText(OVER.join('・'));
    await expect(page.locator('#art-tag-row-over')).toBeVisible();
    await expect(page.locator('#art-tag-row-over')).toContainText('上限（5個・合計30字・1個10字）を超えています');
});

test('② 新しいタグ: 全角11字目・半角21字目・貼り付けが切れる、数字が動く、同じ名前は二重にならない', async ({ page }) => {
    await boot(page);
    await openArt(page, 'a01');
    await openSheet(page);
    const input = page.locator('#art-tag-new');
    await input.fill('あいうえおかきくけこさ');
    await expect(input).toHaveValue('あいうえおかきくけこ');
    await expect(page.locator('#art-tag-new-each')).toHaveText('1個 10/10');
    await input.fill('a'.repeat(21));
    await expect(input).toHaveValue('a'.repeat(20));
    await expect(page.locator('#art-tag-new-each')).toHaveText('1個 10/10');
    // 貼り付け (inputType insertFromPaste) も切れる
    await input.fill('');
    await input.evaluate((el) => {
        el.value = 'かきくけこさしすせそたちつ';
        el.dispatchEvent(new InputEvent('input', { inputType: 'insertFromPaste', bubbles: true }));
    });
    await expect(input).toHaveValue('かきくけこさしすせそ');
    await input.fill('abc');
    await expect(page.locator('#art-tag-new-each')).toHaveText('1個 1.5/10');
    await input.press('Enter');
    await expect(page.locator('#art-tag-sheet-total')).toHaveText('合計 1.5/30');
    await expect(page.locator('#art-tag-sheet-count')).toHaveText('1/5個');
    // 今あるタグ (a02 の「小説」) と同じ名前: その行を付けるだけ・2回打っても二重にならない
    await input.fill('小説');
    await input.press('Enter');
    await expect(page.locator('#art-tag-sheet-count')).toHaveText('2/5個');
    await input.fill('小説');
    await input.press('Enter');
    await expect(page.locator('#art-tag-sheet-count')).toHaveText('2/5個');
    await expect(page.locator('#art-tag-sheet .art-tag-item[data-tag-label="小説"]')).toHaveCount(1);
    await expect(page.locator('#art-tag-sheet-total')).toHaveText('合計 3.5/30');
    await expect.poll(() => getArtDraft(page).then((d) => d && d.tags)).toEqual(['abc', '小説']);
});

test('③ 今あるタグの行: 付ける・外す、入りきらない行 (1個10字超・合計30字) は押しても付かない', async ({ page }) => {
    await boot(page);
    await openArt(page, 'a01');
    await openSheet(page);
    const novel = page.locator('.art-tag-item[data-tag-label="小説"]');
    await novel.click();
    await expect(novel).toHaveAttribute('aria-checked', 'true');
    await novel.click();
    await expect(novel).toHaveAttribute('aria-checked', 'false');
    const long = page.locator(`.art-tag-item[data-tag-label="${LONG}"]`);
    await expect(long).toHaveAttribute('aria-disabled', 'true');
    await expect(long.locator('.art-ls-n')).toHaveText('入りきらない');
    await long.click({ force: true }); // aria-disabled は Playwright が押せない扱いにする＝力ずくで押して、付かないことを見る
    await expect(long).toHaveAttribute('aria-checked', 'false');
    await expect.poll(() => getArtDraft(page).then((d) => d && d.tags)).toEqual([]);
    await page.keyboard.press('Escape');
    await expect(page.locator('#art-tag-sheet')).toBeHidden();
    await backToList(page);
    // 合計30字の記事: 「小説」は合計を超えるので選べない
    await openArt(page, 'a05');
    await openSheet(page);
    await expect(page.locator('#art-tag-sheet-total')).toHaveText('合計 30/30');
    const novel5 = page.locator('.art-tag-item[data-tag-label="小説"]');
    await expect(novel5).toHaveAttribute('aria-disabled', 'true');
    await novel5.click({ force: true });
    await expect(novel5).toHaveAttribute('aria-checked', 'false');
    await expect.poll(() => getArtDraft(page).then((d) => d && d.tags)).toEqual(THIRTY);
});

test('④ ［完了］・戻る・Esc で閉じ、保存先の articles.json にタグが入り、再読込の後も残る', async ({ page }) => {
    await boot(page);
    await openArt(page, 'a01');
    await openSheet(page);
    await page.locator('#art-tag-new').fill('旅');
    await page.locator('#art-tag-new').press('Enter');
    await page.click('#art-tag-sheet-done');
    await expect(page.locator('#art-tag-sheet')).toBeHidden();
    await expect(page.locator('#art-edit-view')).toBeVisible();
    await openSheet(page);
    await page.goBack(); // 戻る＝タグの画面だけ閉じる (見た目のシートと同じ段)
    await expect(page.locator('#art-tag-sheet')).toBeHidden();
    await expect(page.locator('#art-edit-view')).toBeVisible();
    await openSheet(page);
    await page.keyboard.press('Escape');
    await expect(page.locator('#art-tag-sheet')).toBeHidden();
    await expect(page.locator('#art-edit-view')).toBeVisible();
    await expect.poll(() => savedTags(page).then((t) => t.a01), { timeout: 15000 }).toEqual(['旅']);
    // 再読込: 端末の控え (下書き・記事の控え) を消し、保存先の中身だけから読み直す
    const saved = await page.evaluate((p) => window.mem784.get(p).articles, PATH);
    await page.evaluate(() => { Object.keys(localStorage).filter((k) => k.startsWith('bookshelf_art')).forEach((k) => localStorage.removeItem(k)); });
    await boot(page, saved);
    await openArt(page, 'a01');
    await expect(page.locator('#art-tag-row-val')).toHaveText('旅');
    await expect.poll(() => getArtDraft(page).then((d) => d && d.tags)).toEqual(['旅']);
});

test('⑤ 上限を超えている今までの記事: 開いて閉じても消えない・絵は先頭から入る分・外して収まると注記が消える', async ({ page }) => {
    await boot(page);
    const lay = await layoutOf(page, 'a03');
    expect(lay.tags).toEqual(['一', '二', '三', '四', '五']);
    await openArt(page, 'a03');
    await openSheet(page);
    await expect(page.locator('#art-tag-sheet-count')).toHaveText('6/5個');
    await expect(page.locator('#art-tag-sheet-count')).toHaveClass(/is-over/);
    await expect(page.locator('#art-tag-sheet-note')).toHaveText('上限を超えています。外すと収まります');
    await page.keyboard.press('Escape');
    await expect(page.locator('#art-tag-sheet')).toBeHidden();
    expect((await getArtDraft(page)).tags).toEqual(OVER);
    expect((await savedTags(page)).a03).toEqual(OVER);
    await expect(page.locator('#art-tag-row-over')).toBeVisible();
    await openSheet(page);
    await page.locator('.art-tag-item[data-tag-label="六"]').click();
    await expect(page.locator('#art-tag-sheet-count')).toHaveText('5/5個');
    await expect(page.locator('#art-tag-sheet-count')).not.toHaveClass(/is-over/);
    await page.click('#art-tag-sheet-done');
    await expect(page.locator('#art-tag-row-over')).toBeHidden();
    await expect.poll(() => getArtDraft(page).then((d) => d && d.tags)).toEqual(['一', '二', '三', '四', '五']);
});

test('⑧ 絵: 上限いっぱいの記事は版5・タグ5個が1行、まとめて付けた記事の絵は作り直る', async ({ page }) => {
    await boot(page);
    const full = await layoutOf(page, 'a06');
    expect(full.version).toBe(5); // 絵の版 (#1072 でロゴを右下へ移し LAYOUT_VERSION 5)
    expect(full.tags).toEqual(FULL);
    expect(full.tagPx).toBe(25);
    expect(full.dropped).toBe(0);
    // 一覧の絵の控えは版2の hash で作られている
    await expect.poll(() => cachedHash(page, 'a06'), { timeout: 15000 }).toBe(full.hash);
    // 絵は画面に入ったカードから作る＝一番下の a01 まで送る
    await page.locator('#art-list .pp-card[data-id="a01"] .pp-card-art').first().scrollIntoViewIfNeeded();
    await expect.poll(() => cachedHash(page, 'a01'), { timeout: 15000 }).not.toBeNull();
    const before = await cachedHash(page, 'a01');
    await page.click('#art-list-select');
    await page.locator('#art-list .pp-card[data-id="a01"] .pp-card-art').first().click();
    await page.click('#art-bulk-tag');
    await page.locator('#art-tag-new').fill('旅');
    await page.locator('#art-tag-new').press('Enter');
    await page.click('#art-tag-bulk-apply');
    await expect(page.locator('.toast', { hasText: '1件にタグを付けました。' })).toBeVisible();
    expect((await savedTags(page)).a01).toEqual(['旅']);
    const after = await layoutOf(page, 'a01');
    expect(after.tags).toEqual(['旅']);
    expect(after.hash).not.toBe(before);
    await page.locator('#art-list .pp-card[data-id="a01"] .pp-card-art').first().scrollIntoViewIfNeeded();
    await expect.poll(() => cachedHash(page, 'a01'), { timeout: 15000 }).toBe(after.hash);
});

test('⑩ 390px: 行が横に溢れない・行の高さ44以上 (上限超えの注記つきでも)', async ({ page }) => {
    await boot(page);
    await openArt(page, 'a03');
    const geo = await page.evaluate(() => {
        const row = document.getElementById('art-tag-row').getBoundingClientRect();
        const over = document.getElementById('art-tag-row-over').getBoundingClientRect();
        const val = document.getElementById('art-tag-row-val');
        return { row, over, vw: innerWidth, docSw: document.documentElement.scrollWidth, valOverflow: getComputedStyle(val).textOverflow };
    });
    expect(geo.row.height).toBeGreaterThanOrEqual(44);
    expect(geo.row.left).toBeGreaterThanOrEqual(0);
    expect(geo.row.right).toBeLessThanOrEqual(geo.vw);
    expect(geo.over.right).toBeLessThanOrEqual(geo.vw);
    expect(geo.docSw).toBeLessThanOrEqual(geo.vw);
});
