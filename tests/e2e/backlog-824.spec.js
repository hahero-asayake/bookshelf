// イシュー#824（ローンチ③・後回しにした指摘の1群目）：07 の U-2・U-7・U-3(a) を画面の操作から確かめる。
// U-2: 本の一覧の一括バー (#bulk-bar) を、記事一覧の帯 (#art-bulk-bar) と同じく画面の下に固定する。
// 起動は tests/e2e/shelf-path-label.spec.js と同じ型 (localStorage に見本を入れ、保存だけ差し替える)。
import { test, expect } from './helpers/test-base.js';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const here = dirname(fileURLToPath(import.meta.url));
const fixtureUserData = readFileSync(join(here, '../fixtures/fixture-userdata.json'), 'utf-8');
const fixtureLibrary = readFileSync(join(here, '../fixtures/fixture-library.json'), 'utf-8');
const shelvesFixture = readFileSync(join(here, '../fixtures/shelves-path.json'), 'utf-8');

// 見本 (本150冊・本棚18) を localStorage に入れて起動する
async function boot(page) {
    await page.addInitScript(([userData, library, shelvesJson]) => {
        const ud = JSON.parse(userData);
        const lib = JSON.parse(library);
        const fx = JSON.parse(shelvesJson);
        const a = (n) => 'B0000' + String(n).padStart(5, '0');
        const tmpl = lib.books[0];
        lib.books = [];
        for (let n = 1; n <= fx.bookCount; n++) lib.books.push({ ...tmpl, asin: a(n), title: `見本の本 ${String(n).padStart(3, '0')}`, acquiredTime: 1700000000000 + n * 1000 });
        const all = ud.bookshelves.find((b) => b.isSpecial);
        const proto = ud.bookshelves.find((b) => !b.isSpecial);
        all.books = lib.books.map((b) => b.asin);
        ud.bookOrder = ud.bookOrder || {};
        ud.bookOrder[all.id] = all.books.slice();
        const expand = (s) => {
            const out = [];
            for (const [x, y] of (s.ranges || [])) for (let n = x; n <= y; n++) out.push(a(n));
            for (const n of (s.extra || [])) out.push(a(n));
            return [...new Set(out)];
        };
        const shelves = fx.shelves.map((s) => ({ ...proto, id: s.id, internalId: s.internalId, name: s.name, parent: s.parent || all.internalId, books: expand(s), notes: {}, isSpecial: false }));
        ud.bookshelves = [all, ...shelves];
        for (const s of shelves) ud.bookOrder[s.id] = s.books.slice();
        localStorage.setItem('virtualBookshelf_userData', JSON.stringify(ud));
        localStorage.setItem('virtualBookshelf_library', JSON.stringify(lib));
        localStorage.setItem('bookshelf_sync', JSON.stringify({ method: 'local' }));
    }, [fixtureUserData, fixtureLibrary, shelvesFixture]);
    await page.goto('index.html');
    await page.waitForFunction(() => window.bookshelf && window.bookshelf.userData && (window.bookshelf.books || []).length >= 150);
    await page.evaluate(() => { window.bookshelf.saveUserData = async () => {}; });
}

// 一括バーの矩形と、真ん中の点に一番上で描かれている物がバーの中か
async function barState(page) {
    return page.evaluate(() => {
        const bar = document.getElementById('bulk-bar');
        const r = bar.getBoundingClientRect();
        const top = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
        return { top: r.top, bottom: r.bottom, vh: window.innerHeight, onTop: !!top && bar.contains(top) };
    });
}

for (const vp of [{ width: 390, height: 844 }, { width: 1280, height: 800 }]) {
    test.describe(`U-2 一括バーは画面の下に固定 (${vp.width})`, () => {
        test.use({ viewport: vp });
        test('本を選んで一番下まで流しても、一括バーが画面の中に見えていて押せる', async ({ page }) => {
            await boot(page);
            // 「すべての本」(150冊) を開く (ホームでは複数選択のボタンが出ない)
            await page.evaluate(() => window.bookshelf.switchBookshelf(window.bookshelf.userData.bookshelves.find((b) => b.isSpecial).id));
            await page.locator('#toggle-select-mode').filter({ visible: true }).first().click();
            const items = page.locator('#bookshelf .book-item');
            await expect(items.first()).toBeVisible();
            await items.nth(0).click();
            await expect(page.locator('#bulk-bar')).toBeVisible();
            await expect(page.locator('#bulk-count')).toHaveText('1 冊選択中');
            // 本の一覧が流れる箱を一番下まで流す (人の操作に近いよう、最後の本を画面へ出す)
            await items.last().scrollIntoViewIfNeeded();
            await expect.poll(async () => {
                const s = await barState(page);
                return s.top >= 0 && s.bottom <= s.vh + 0.5 && s.onTop;
            }).toBe(true);
            // 流した後もバーのボタンで操作できる (選択解除で選ぶ数が0になる)
            await page.locator('#bulk-clear').click();
            await expect(page.locator('#bulk-count')).toHaveText('0 冊選択中');
            await expect(page.locator('#bookshelf .book-item.selected')).toHaveCount(0);
        });
    });
}

// U-7: 初回 (蔵書0・保存先なし) は、ホームのようこそ案内の 1「保存先を選ぶ」と、上の帯「保存先が未設定です」が同じことを言っていた。
// 案内が見えている間は帯のその行を出さず、案内を閉じた時・本棚の画面へ移った時は出す。
for (const vp of [{ width: 390, height: 844 }, { width: 1280, height: 800 }]) {
    test.describe(`U-7 初回の帯と案内 (${vp.width})`, () => {
        test.use({ viewport: vp });
        test('案内が見えている間は帯の「保存先が未設定」を出さず、本棚へ移る・案内を閉じると出る', async ({ page }) => {
            await page.goto('index.html');
            await page.waitForFunction(() => window.bookshelf && window.bookshelf.userData);
            const welcome = page.locator('#dashboard-welcome');
            const unsetRow = page.locator('#app-status-bar .status-row[data-sync-unset]');
            await expect(welcome).toBeVisible();
            await expect(welcome.locator('button[data-dw="sync"]')).toHaveText('保存先を選ぶ');
            await expect(unsetRow).toHaveCount(1);
            await expect(unsetRow).toBeHidden();
            // 本棚の画面 (すべての本) へ移ると、案内は見えないので帯の行が出る
            await page.evaluate(() => window.bookshelf.switchBookshelf(window.bookshelf.userData.bookshelves.find((b) => b.isSpecial).id));
            await expect(unsetRow).toBeVisible();
            await expect(unsetRow).toContainText('保存先が未設定です');
            // ホームへ戻ると、また案内だけになる
            await (vp.width < 900 ? page.locator('[data-mobile-nav="home"]') : page.locator('.sidebar-brand')).click(); // 下のナビ / 左上の名前
            await expect(welcome).toBeVisible();
            await expect(unsetRow).toBeHidden();
            // 案内を閉じると帯の行が出て、［保存先を選ぶ］が押せる
            await page.locator('#dw-close').click();
            await expect(welcome).toHaveCount(0);
            await expect(unsetRow).toBeVisible();
            await expect(unsetRow.locator('[data-status-action="open-sync"]')).toBeEnabled();
        });
    });
}
