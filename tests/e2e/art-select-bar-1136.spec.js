// イシュー#1136: 記事の一覧で記事を選択している状態の動き (設計書24 L-2・ADR-272)。どれも画面の操作で通す。
//   終わり方   … 終了・Esc・戻る・入口をもう一度・頭の「←」のどれでも選択だけが終わり、画面は移らない
//   操作の後   … タグ・push・削除の後は0件で選択が続く。記事が無くなった時は終わる。途中で失敗したら送れなかった記事だけが残る
//   場所       … 「終了」の右端・帯の下端・知らせが帯に重ならない事 (px は同じ画面の要素どうしで比べる)
//   キー       … カードの並びは Tab で1回だけ止まり、中は矢印。メニューも矢印で動く
import { test, expect } from './helpers/test-base.js';
import { mockSyncReady } from './helpers/sync.js';
import { toggleArtListByTag } from './helpers/art-list.js';

const PATH = 'private/publish/articles.json';
const T0 = Date.UTC(2026, 10, 1);
const art = (n, o = {}) => ({
    id: `a${n}`, slug: `a${n}`, publicId: null, title: `見本の記事${n}`, tags: [], blocks: [{ id: `b${n}`, type: 'text', markdown: '本文' }],
    theme: { layout: 'book-a-shelf-a', color: 'gold-white' }, sourceShelfId: null, published: false, createdAt: T0 + n, updatedAt: T0 + 1000 - n, lastBuiltAt: null, ...o,
});
const pushed = (n, o) => art(n, { published: true, publicId: `pub${n}xxxxx`, lastBuiltAt: T0 + 9000, ...o });
const six = () => [art(1), art(2), pushed(3), art(4), pushed(5), art(6)]; // 並びは更新順＝この順

async function boot(page, { width = 1280, articles = six() } = {}) {
    await page.setViewportSize({ width, height: 844 });
    const errors = [];
    page.on('pageerror', (e) => errors.push(String(e)));
    await page.addInitScript(() => localStorage.setItem('bookshelf_sync', JSON.stringify({ method: 'local', hub: { username: 'u1136' } })));
    await page.goto('index.html');
    await expect.poll(() => page.evaluate(() => !!(window.bookshelf && window.bookshelf.userData))).toBe(true);
    // 保存先と、公開の書き出しだけを差し替える (1件の push は本物の道を通る)。failAt = n 回目の書き出しだけ失敗
    await page.evaluate(([arts, path]) => {
        const bs = window.bookshelf;
        bs.saveUserData = async () => {};
        if (window.HubAuth) window.HubAuth.renderSignInButton = () => {};
        bs.userData.settings = Object.assign({}, bs.userData.settings, { ackFreeAffiliate: true });
        const mem = new Map([[path, { articles: arts }]]);
        bs.storage.adapter.readJSON = async (p) => (mem.has(p) ? JSON.parse(JSON.stringify(mem.get(p))) : null);
        bs.storage.adapter.writeJSON = async (p, d) => { mem.set(p, JSON.parse(JSON.stringify(d))); };
        window.t1136 = { n: 0, failAt: 0 };
        bs._runPublishExport = async ({ publishIds = [] } = {}) => {
            if (++window.t1136.n === window.t1136.failAt) return { ok: false, error: 'offline', result: { errors: [] } };
            for (const id of publishIds) await bs.publishArticleStore.update(id, { lastBuiltAt: Date.now() });
            return { ok: true, result: { siteUrl: 'https://example.invalid/', errors: [], articles: [] } };
        };
    }, [articles, PATH]);
    await mockSyncReady(page, true);
    await page.evaluate(() => window.bookshelf.openPublishPagesModal());
    await expect(page.locator('#publish-pages-modal')).toBeVisible();
    await expect(cards(page)).toHaveCount(articles.length);
    return errors;
}

const bar = (page) => page.locator('#art-bulk-bar');
const cards = (page) => page.locator('#art-list .pp-card');
const cardOf = (page, n) => page.locator(`#art-list .pp-card[data-id="a${n}"] .pp-card-art`);
const pick = async (page, ...ns) => { for (const n of ns) await cardOf(page, n).first().click(); };
const marked = (page) => page.locator('#art-list .pp-card.is-picked');
const markedIds = (page) => marked(page).evaluateAll((els) => els.map((e) => e.dataset.id).sort());
const ids = (page) => page.evaluate(() => window.bookshelf.publishArticleStore.articles().map((a) => a.id).sort());
const hash = (page) => page.evaluate(() => location.hash);
const toastOf = (page, text) => page.locator('.toast', { hasText: text });
const ok = (page) => page.locator('.cfm-overlay .cfm-ok').click();
const box = (loc) => loc.evaluate((el) => { const r = el.getBoundingClientRect(); return { l: r.left, r: r.right, t: r.top, b: r.bottom, h: r.height }; });
// 字そのものの右端・左端 (ボタンの箱は、余白が在っても字より広い)
const textBox = (loc) => loc.evaluate((el) => { const g = document.createRange(); g.selectNodeContents(el); const r = g.getBoundingClientRect(); return { l: r.left, r: r.right, t: r.top }; });
const start = async (page) => { await page.locator('#art-list-select').click(); await expect(bar(page)).toBeVisible(); };
async function expectCount(page, n) {
    await expect(bar(page)).toBeVisible();
    await expect(page.locator('#art-bulk-count')).toHaveText(n ? `${n}件を選択中` : '0件');
}
// 操作の後: 0件に戻り、選択の状態は続く
async function expectAfterOp(page) {
    await expectCount(page, 0);
    await expect(marked(page)).toHaveCount(0);
    await expect(page.locator('#art-list-select')).toHaveAttribute('aria-pressed', 'true');
    for (const id of ['#art-bulk-tag', '#art-bulk-publish', '#art-bulk-delete']) await expect(page.locator(id)).toBeDisabled();
    await expect(page.locator('#art-bulk-all')).toBeFocused();
}
async function expectEnded(page, url) {
    await expect(bar(page)).toBeHidden();
    await expect(marked(page)).toHaveCount(0);
    await expect(page.locator('#publish-pages-modal')).toBeVisible();
    await expect(page.locator('#art-list-view')).toBeVisible();
    expect(await hash(page)).toBe(url);
}
// 知らせの下端は帯の上端より上 (動きが落ち着いてから測る)
async function expectToastAboveBar(page, text) {
    const t = toastOf(page, text);
    await expect(t).toBeVisible();
    await expect.poll(async () => (await box(t)).b - (await box(bar(page))).t).toBeLessThanOrEqual(0);
}
async function addTag(page, name) {
    await page.locator('#art-bulk-tag').click();
    await expect(page.locator('#art-tag-sheet')).toBeVisible();
    await page.locator('#art-tag-new').fill(name);
    await page.locator('#art-tag-new').press('Enter');
    await page.locator('#art-tag-bulk-apply').click();
    await expect(page.locator('#art-tag-sheet')).toBeHidden();
}

for (const width of [1280, 390]) {
    test.describe(`幅${width}`, () => {
        test('終了・Esc・戻る・入口・頭の「←」のどれでも選択だけが終わり、もう1回の戻るでホーム', async ({ page }) => {
            const errors = await boot(page, { width });
            const url = await hash(page);
            const back = page.locator('#publish-pages-close');
            await expect(back).toHaveAttribute('aria-label', '戻る');
            const ways = [() => page.locator('#art-bulk-end').click(), () => page.keyboard.press('Escape'), () => page.goBack(), () => page.locator('#art-list-select').click(), () => back.click()];
            for (const end of ways) {
                await start(page);
                await pick(page, 1, 3);
                await expectCount(page, 2);
                await end();
                await expectEnded(page, url);
            }
            await page.goForward(); // 進むでは選択を始め直さない
            await expectEnded(page, url);
            await page.goBack();
            await expect(page.locator('#publish-pages-modal')).toBeHidden();
            await expect(page.locator('body')).toHaveClass(/app-view-main/);
            expect(errors).toEqual([]);
        });

        test('タグ・push・削除の後は0件で選択が続き、知らせは帯に重ならない', async ({ page }) => {
            const errors = await boot(page, { width });
            await start(page);
            await pick(page, 1, 3);
            await addTag(page, '見本');
            await expectToastAboveBar(page, '2件にタグを付けました。');
            await expectAfterOp(page);
            await pick(page, 1, 3);
            await page.locator('#art-bulk-publish').click();
            await ok(page);
            await expectToastAboveBar(page, '2件をpushしました。');
            await expectAfterOp(page);
            await pick(page, 2, 4);
            await page.locator('#art-bulk-delete').click();
            await ok(page);
            await expectToastAboveBar(page, '2件を削除しました。');
            await expectAfterOp(page);
            expect(await ids(page)).toEqual(['a1', 'a3', 'a5', 'a6']);
            await expect(cards(page)).toHaveCount(4);
            expect(errors).toEqual([]);
        });

        test('未pushとpush済が混ざった削除は、未pushの記事だけに効く。push済だけなら押せない', async ({ page }) => {
            await boot(page, { width });
            await start(page);
            await expect(page.locator('#art-bulk-note')).toBeHidden();
            await pick(page, 3);
            await expect(page.locator('#art-bulk-note')).toHaveText('push済の記事は、まとめて削除できません。');
            await expect(page.locator('#art-bulk-delete')).toBeDisabled();
            await pick(page, 5, 2);
            await expectCount(page, 3);
            await expect(page.locator('#art-bulk-note')).toBeVisible();
            await page.locator('#art-bulk-delete').click();
            await expect(page.locator('.cfm-overlay')).toContainText('1件の記事を削除します。取り消せません。');
            await expect(page.locator('.cfm-overlay')).toContainText('push済の2件は削除しません。');
            await ok(page);
            await expectToastAboveBar(page, '1件を削除しました。');
            await expectAfterOp(page);
            expect(await ids(page)).toEqual(['a1', 'a3', 'a4', 'a5', 'a6']);
        });

        test('記事が1件も無くなった時は、選択の状態も終わる', async ({ page }) => {
            await boot(page, { width, articles: [art(1), art(2)] });
            const url = await hash(page);
            await start(page);
            await page.locator('#art-bulk-all').click();
            await page.locator('#art-bulk-delete').click();
            await ok(page);
            await expect(toastOf(page, '2件を削除しました。')).toBeVisible();
            await expectEnded(page, url);
            await expect(page.locator('#art-list .pp-empty')).toContainText('まだ記事がありません。');
            await expect(page.locator('#art-list .pp-empty [data-act="new"]')).toBeEnabled();
            // ボタンは文の下で、左右の中央は枠とそろう
            const [li, mk] = [await box(page.locator('#art-list .pp-empty')), await box(page.locator('#art-list .pp-empty [data-act="new"]'))];
            expect(Math.abs((li.l + li.r) - (mk.l + mk.r)) / 2).toBeLessThanOrEqual(1);
            await expect(page.locator('#art-new')).toBeFocused();
            // 段も外れている＝もう1回の戻るでホーム
            await page.goBack();
            await expect(page.locator('#publish-pages-modal')).toBeHidden();
        });

        test('pushが途中で失敗した時は、送れなかった記事だけが選択したまま残り、帯と知らせの件数が合う', async ({ page }) => {
            await boot(page, { width });
            await start(page);
            await pick(page, 1, 2, 4, 5); // 5 は push済＝残った時に理由の行が出て、帯が1行高くなる
            await page.evaluate(() => { window.t1136.failAt = 2; });
            await page.locator('#art-bulk-publish').click();
            await ok(page);
            await expectToastAboveBar(page, '4件中1件をpushし、「見本の記事2」で止まりました（残りは選択したまま）。');
            await expect(page.locator('#art-bulk-note')).toBeVisible();
            await expectCount(page, 4 - 1);
            expect(await markedIds(page)).toEqual(['a2', 'a4', 'a5']);
        });

        test('「終了」の右端は決まった線にそろい、全部選択しても場所が変わらない。記事が1件でも帯は画面の下', async ({ page }) => {
            await boot(page, { width, articles: [art(1)] });
            await start(page);
            const end = page.locator('#art-bulk-end'), all = page.locator('#art-bulk-all');
            const line = async () => (width < 700 ? (await box(page.locator('#art-bulk-delete'))).r
                : bar(page).evaluate((el) => { const s = getComputedStyle(el); return el.getBoundingClientRect().right - parseFloat(s.borderRightWidth) - parseFloat(s.paddingRight); }));
            const zero = await textBox(end), zeroBar = await box(bar(page));
            expect(Math.abs(zero.r - await line())).toBeLessThanOrEqual(1);
            await all.click();
            await expect(all).toHaveText('選択をすべて解除');
            const full = await textBox(end), fullBar = await box(bar(page));
            expect(Math.abs(full.r - zero.r)).toBeLessThanOrEqual(1);
            expect(Math.abs(full.t - zero.t)).toBeLessThanOrEqual(1);
            expect(Math.abs(fullBar.h - zeroBar.h)).toBeLessThanOrEqual(1);
            expect(Math.abs(full.r - await line())).toBeLessThanOrEqual(1);
            expect((await box(all)).r).toBeLessThanOrEqual(full.l);
            // 帯の下の空きは、帯の高さより小さい＝画面の下に付いている
            const gap = await page.evaluate(() => window.innerHeight) - fullBar.b;
            expect(gap).toBeGreaterThan(0);
            expect(gap).toBeLessThan(fullBar.h);
            expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
        });

        test('タグの上限を超える記事が在る時は、画面の下の知らせに題を3件まで出し、閉じるまで残す', async ({ page }) => {
            const full = { tags: ['一', '二', '三', '四', '五'] };
            await boot(page, { width, articles: [art(1), art(2, full), art(3, full), art(4, full), art(5, full)] });
            await start(page);
            await page.locator('#art-bulk-all').click();
            await addTag(page, '見本');
            await expectToastAboveBar(page, '1件にタグを付けました（上限を超える4件を除く）。');
            const t = toastOf(page, '上限を超える4件');
            await expect(t).toHaveClass(/toast-warn/);
            for (const n of [2, 3, 4]) await expect(t).toContainText(`・見本の記事${n}`);
            await expect(t).not.toContainText('見本の記事5');
            await expect(t).toContainText('ほか1件');
            await expect(page.locator('.cfm-overlay')).toHaveCount(0);
            await expectAfterOp(page);
            await t.locator('.toast-close').click();
            await expect(t).toHaveCount(0);
        });

        test('1件の削除と複製も、題を入れて知らせる', async ({ page }) => {
            await boot(page, { width });
            await page.locator('#art-list .pp-card[data-id="a2"] .pp-row-more').click();
            await page.locator('#art-row-menu [data-row-act="del"]').click();
            await expect(page.locator('.cfm-overlay')).toContainText('取り消せません。');
            await ok(page);
            await expect(toastOf(page, '「見本の記事2」を削除しました。')).toBeVisible();
            await cardOf(page, 1).click();
            await page.locator('#art-more-btn').click();
            await page.locator('#art-dup').click();
            await expect(toastOf(page, '「見本の記事1」を複製しました。')).toBeVisible();
            await expect(cards(page)).toHaveCount(6);
        });
    });
}

test.describe('キーだけで動かす', () => {
    const at = (page) => page.evaluate(() => { const a = document.activeElement, c = a.closest('.pp-card'); return c ? `${c.dataset.sec}/${c.dataset.id}/${a.classList.contains('pp-row-more') ? '…' : '絵'}` : a.id || a.tagName; });
    const stops = (page, sel) => page.locator(`#art-list ${sel}`).evaluateAll((els) => els.filter((e) => e.tabIndex === 0).length);

    test('カードの並びは Tab で1回だけ止まり、中は矢印で動く。「…」は今のカードの物だけ', async ({ page }) => {
        await boot(page);
        expect(await stops(page, '.pp-card-art')).toBe(1);
        expect(await stops(page, '.pp-row-more')).toBe(1);
        await cardOf(page, 1).focus();
        await page.keyboard.press('ArrowRight');
        expect(await at(page)).toBe('/a2/絵');
        expect(await stops(page, '.pp-card-art')).toBe(1);
        await page.keyboard.press('Tab');
        expect(await at(page)).toBe('/a2/…');
        await page.keyboard.press('Tab');
        expect(await at(page)).not.toContain('/');
        await cardOf(page, 2).focus();
        await page.keyboard.press('End');
        expect(await at(page)).toBe('/a6/絵');
        await page.keyboard.press('Home');
        expect(await at(page)).toBe('/a1/絵');
        // ↓ は下の行の同じ列
        const from = await box(cardOf(page, 1));
        await page.keyboard.press('ArrowDown');
        const to = await page.evaluate(() => { const r = document.activeElement.getBoundingClientRect(); return { l: r.left, t: r.top }; });
        expect(to.t).toBeGreaterThan(from.t);
        expect(Math.abs(to.l - from.l)).toBeLessThanOrEqual(1);
    });

    test('選択中は Space と Enter で印を付け外しし、Esc の後も同じカードに居る', async ({ page }) => {
        await boot(page);
        await start(page);
        await cardOf(page, 1).focus();
        await page.keyboard.press('ArrowRight');
        await page.keyboard.press('Space');
        await expectCount(page, 1);
        expect(await markedIds(page)).toEqual(['a2']);
        await page.keyboard.press('Enter');
        await expectCount(page, 0);
        await page.keyboard.press('Escape');
        await expect(bar(page)).toBeHidden();
        await expect(cardOf(page, 2)).toBeFocused();
    });

    test('タグの段で同じ記事が2枚出ても、描き直しの後は居た段のカードへ戻り、↓ は次の段へ動く', async ({ page }) => {
        await boot(page, { articles: [art(1, { tags: ['あ', 'い'] }), art(2, { tags: ['あ'] }), art(4, { tags: ['う'] }), art(6, { tags: ['え'] })] });
        await toggleArtListByTag(page);
        const a1 = page.locator('#art-list .pp-card[data-id="a1"]');
        await expect(a1).toHaveCount(2);
        const sec = await a1.nth(1).getAttribute('data-sec');
        expect(await a1.nth(0).getAttribute('data-sec')).not.toBe(sec);
        await start(page);
        await a1.nth(0).locator('.pp-card-art').focus();
        await page.keyboard.press('ArrowDown');
        expect(await at(page)).toBe(`${sec}/a1/絵`);
        // カードが1枚だけの段からも、段を飛ばさずにすぐ下の段へ
        const next = await cards(page).nth(3).evaluate((el) => `${el.dataset.sec}/${el.dataset.id}/絵`);
        await page.keyboard.press('ArrowDown');
        expect(await at(page)).toBe(next);
        await page.keyboard.press('ArrowUp');
        expect(await at(page)).toBe(`${sec}/a1/絵`);
        await page.keyboard.press('Escape');
        await expect(bar(page)).toBeHidden();
        await expect.poll(() => at(page)).toBe(`${sec}/a1/絵`);
    });

    test('検索で絞っている間も、検索の欄はつぶれず、「並び順」「選択」と同じ行に在る', async ({ page }) => {
        await boot(page);
        await page.locator('#art-list-search').fill('記事1');
        await expect(page.locator('#art-list-clear')).toBeVisible();
        for (const width of [1280, 768, 390, 360, 320]) {
            await page.setViewportSize({ width, height: 844 });
            const [s, b] = [await box(page.locator('#art-list-search')), await box(page.locator('#art-list-select'))];
            expect(s.r - s.l, `幅${width}`).toBeGreaterThanOrEqual(90);
            expect(Math.abs((s.t + s.b) - (b.t + b.b)) / 2, `幅${width}`).toBeLessThanOrEqual(1);
            expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), `幅${width}`).toBeLessThanOrEqual(0);
        }
    });

    test('書く画面の字の無い「←」は、印が箱の中央に在る', async ({ page }) => {
        await boot(page);
        await page.locator('#art-new').click();
        const back = page.locator('#art-back');
        await expect(back).toBeVisible();
        const [b, i] = [await box(back), await box(back.locator('svg'))];
        expect(Math.abs((b.l + b.r) - (i.l + i.r)) / 2).toBeLessThanOrEqual(1);
    });

    test('書く画面の「…」は矢印で動き、Esc と Tab で閉じて「…」へ戻る', async ({ page }) => {
        await boot(page);
        await cardOf(page, 1).click();
        const btn = page.locator('#art-more-btn'), menu = page.locator('#art-more-menu');
        const items = menu.locator('[role^="menuitem"]:not([disabled]):visible');
        for (const key of ['Escape', 'Tab']) {
            await btn.focus();
            await page.keyboard.press('Enter');
            await expect(items.first()).toBeFocused();
            await page.keyboard.press('ArrowDown');
            await expect(items.nth(1)).toBeFocused();
            await page.keyboard.press('End');
            await expect(items.last()).toBeFocused();
            await page.keyboard.press(key);
            await expect(menu).toBeHidden();
            await expect(btn).toBeFocused();
        }
        await expect(page.locator('#art-edit-view')).toBeVisible();
    });
});
