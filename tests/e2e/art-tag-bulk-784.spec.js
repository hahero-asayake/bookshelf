// イシュー#784 step4: 一覧の「選ぶ」の帯の［タグ］から、選んだ記事にまとめてタグを付ける (付けるだけ)。
// 入りきらない記事には何も付けず、件数と題を消えない箱で出す。書き込みは1回・失敗したら何も付けない。
// 保存先は art-list-tools-779.spec.js と同じく adapter の readJSON/writeJSON を手元の入れ物に差し替える。
import { test, expect } from './helpers/test-base.js';
import { devices } from '@playwright/test';
import { mockSyncReady } from './helpers/sync.js';
import { getArtDraft } from './helpers/art-editor.js';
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
const four = () => [art(1, []), art(2, ['小説']), art(3, ['一', '二', '三', '四', '五']), art(4, ['旅'])];

async function boot(page, articles = four()) {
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
            if (window.failWrite784) throw new Error('offline');
            if (p === path) window.writes784++;
            mem.set(p, JSON.parse(JSON.stringify(d)));
        };
    }, [articles, PATH]);
    await mockSyncReady(page, true);
    await page.evaluate(() => window.bookshelf.openPublishPagesModal());
    await expect(page.locator('#art-list-view')).toBeVisible();
}
const savedTags = (page) => page.evaluate((p) => Object.fromEntries((window.mem784.get(p).articles || []).map((a) => [a.id, a.tags])), PATH);
const pickAll = async (page) => {
    await page.click('#art-list-select');
    for (const id of ['a01', 'a02', 'a03', 'a04']) await page.locator(`#art-list .pp-card[data-id="${id}"] .pp-card-art`).first().click();
    await expect(page.locator('#art-bulk-count')).toHaveText('4本を選択中');
};
const chooseTags = async (page) => {
    await page.click('#art-bulk-tag');
    const sheet = page.locator('#art-tag-sheet');
    await expect(sheet).toBeVisible();
    await expect(page.locator('#art-tag-sheet .art-tag-item[aria-checked="true"]')).toHaveCount(0); // 四角は全部空から
    await page.locator('.art-tag-item[data-tag-label="小説"]').click();
    await page.locator('#art-tag-new').fill('旅');
    await page.locator('#art-tag-new').press('Enter');
    await expect(page.locator('#art-tag-sheet-count')).toHaveText('2/5個');
    await expect(page.locator('#art-tag-bulk-apply')).toHaveText('4本に付ける');
};

test('選んだ記事にまとめて付ける・入りきらない記事は付けず、件数と題を箱で出す・書き込みは1回', async ({ page }) => {
    await boot(page);
    await pickAll(page);
    await expect(page.locator('#art-bulk-tag')).toBeVisible();
    await chooseTags(page);
    const before = await page.evaluate(() => window.writes784);
    await page.click('#art-tag-bulk-apply');
    const box = page.locator('.cfm-overlay');
    await expect(box).toBeVisible();
    await expect(box).toContainText('3本に付けました');
    await expect(box).toContainText('1本は上限を超えるので付けていません');
    await expect(box).toContainText('記事03');
    await expect(box.locator('.cfm-cancel')).toHaveCount(0); // ボタンは1つ
    await box.locator('.cfm-ok').click();
    await expect(page.locator('#art-tag-sheet')).toBeHidden();
    await expect(page.locator('#art-bulk-bar')).toBeHidden(); // 選ぶ状態の後始末 (まとめて消すと同じ)
    expect(await page.evaluate(() => window.writes784) - before).toBe(1);
    expect(await savedTags(page)).toEqual({ a01: ['小説', '旅'], a02: ['小説', '旅'], a03: ['一', '二', '三', '四', '五'], a04: ['旅', '小説'] });
});

// イシュー#1036: ボタンが1つの箱 (cancelLabel:null) を通る実際の入口はここだけ＝Enter で閉じられる事を守る。
// 閉じるとフォーカスは [選ぶ] へ戻る。同じ Enter でそこがもう一度押されると、選ぶ状態に入り直してしまう (帯が残る)
test('付けた件数の箱 (ボタン1つ) は Enter で閉じ、選ぶ状態も片付く', async ({ page }) => {
    await boot(page);
    await pickAll(page);
    await chooseTags(page);
    const before = await page.evaluate(() => window.writes784);
    await page.click('#art-tag-bulk-apply');
    const box = page.locator('.cfm-overlay');
    await expect(box).toContainText('3本に付けました');
    await expect(box.locator('.cfm-cancel')).toHaveCount(0);
    await expect(box.locator('.cfm-ok')).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(box).toHaveCount(0);
    await expect(page.locator('#art-tag-sheet')).toBeHidden();
    await expect(page.locator('#art-bulk-bar')).toBeHidden();
    expect(await page.evaluate(() => window.writes784) - before).toBe(1);
    expect(await savedTags(page)).toEqual({ a01: ['小説', '旅'], a02: ['小説', '旅'], a03: ['一', '二', '三', '四', '五'], a04: ['旅', '小説'] });
});

test('書き込みが失敗したら何も付けず知らせ、画面と選んだ状態は残す', async ({ page }) => {
    await boot(page);
    await pickAll(page);
    await chooseTags(page);
    await page.evaluate(() => { window.failWrite784 = true; });
    await page.click('#art-tag-bulk-apply');
    await expect(page.locator('.toast', { hasText: 'タグを付けられませんでした' })).toBeVisible();
    await expect(page.locator('#art-tag-sheet')).toBeVisible();
    expect(await page.evaluate(() => window.bookshelf.publishArticleStore.articles().map((a) => a.tags))).toEqual(four().map((a) => a.tags));
    await page.click('#art-tag-sheet-done'); // 「閉じる」＝付けずに閉じる
    await expect(page.locator('#art-tag-sheet')).toBeHidden();
    await expect(page.locator('#art-bulk-count')).toHaveText('4本を選択中');
});

test("切り替え artTagRow '0' では帯に［タグ］を出さない", async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem('bookshelf.flag.artTagRow', '0'));
    await boot(page);
    await page.click('#art-list-select');
    await expect(page.locator('#art-bulk-bar')).toBeVisible();
    await expect(page.locator('#art-bulk-tag')).toBeHidden();
});

// #780 (復元の3方向): 端末の下書き (bookshelf_art_draft_*・baseKind delivered) がある記事にまとめて付けた後、開いてもタグが消えない
test('端末の下書きがある記事にまとめて付けても、開いた時にタグが残る (下書きの題も残る)', async ({ page }) => {
    const arts = four();
    const a1 = arts[0];
    await page.addInitScript((a) => {
        const draft = { title: '下書きの題', tags: [], blocks: a.blocks, theme: a.theme, sourceShelfId: null, adTag: null };
        localStorage.setItem('bookshelf_art_draft_' + a.id, JSON.stringify({ id: a.id, updatedAt: a.updatedAt + 1000, draft, base: a, baseKind: 'delivered' }));
    }, a1);
    await boot(page, arts);
    await page.click('#art-list-select');
    await page.locator('#art-list .pp-card[data-id="a01"] .pp-card-art').first().click();
    await page.click('#art-bulk-tag');
    await page.locator('#art-tag-new').fill('旅');
    await page.locator('#art-tag-new').press('Enter');
    await page.click('#art-tag-bulk-apply');
    await expect(page.locator('.toast', { hasText: '1本に付けました' })).toBeVisible();
    expect((await savedTags(page)).a01).toEqual(['旅']);
    await page.locator('#art-list .pp-card[data-id="a01"] .pp-card-art').first().click();
    await expect(page.locator('#art-edit-view')).toBeVisible();
    await expect.poll(() => getArtDraft(page).then((d) => d && d.tags)).toEqual(['旅']);
    await expect.poll(() => getArtDraft(page).then((d) => d && d.title)).toBe('下書きの題');
});
