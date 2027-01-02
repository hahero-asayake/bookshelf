// イシュー#824（ローンチ③・後回しにした指摘の1群目）：07 の U-2・U-7・U-3(a) を画面の操作から確かめる。
// U-2: 本の一覧の一括バー (#bulk-bar) を、記事一覧の帯 (#art-bulk-bar) と同じく画面の下に固定する。
// 起動は tests/e2e/shelf-path-label.spec.js と同じ型 (localStorage に見本を入れ、保存だけ差し替える)。
import { test, expect } from './helpers/test-base.js';
import { waitForAppLoaded } from './helpers/app-misc.js';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { openImportData, expectAllPicked } from './helpers/import.js';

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
            // 「すべての本」(150冊) を開く (ホームでは「選択」のボタンが出ない)
            await page.evaluate(() => window.bookshelf.switchBookshelf(window.bookshelf.userData.bookshelves.find((b) => b.isSpecial).id));
            await page.locator('#toggle-select-mode').filter({ visible: true }).first().click();
            const items = page.locator('#bookshelf .book-item');
            await expect(items.first()).toBeVisible();
            await items.nth(0).click();
            await expect(page.locator('#bulk-bar')).toBeVisible();
            await expect(page.locator('#bulk-count')).toHaveText('1冊を選択中');
            // 本の一覧が流れる箱を一番下まで流す (人の操作に近いよう、最後の本を画面へ出す)
            await items.last().scrollIntoViewIfNeeded();
            await expect.poll(async () => {
                const s = await barState(page);
                return s.top >= 0 && s.bottom <= s.vh + 0.5 && s.onTop;
            }).toBe(true);
            // 流した後もバーのボタンで操作できる ([すべて選択] → [選択をすべて解除] で選ぶ数が0になる)
            await page.locator('#bulk-all').click();
            await expect(page.locator('#bulk-all')).toHaveText('選択をすべて解除');
            await page.locator('#bulk-all').click();
            await expect(page.locator('#bulk-count')).toHaveText('0冊');
            await expect(page.locator('#bookshelf .book-item.selected')).toHaveCount(0);
        });
    });
}

// ホームに居る間: 案内が在る＝帯の「保存先が未設定」の行は隠れて body に印が在る／案内が無い＝行が出て印が無い
async function expectWelcomeInSync(page, present) {
    await expect(page.locator('#dashboard-welcome')).toHaveCount(present ? 1 : 0);
    const row = page.locator('#app-status-bar .status-row[data-sync-unset]');
    await expect(row).toHaveCount(1);
    if (present) await expect(row).toBeHidden(); else await expect(row).toBeVisible();
    await expect.poll(() => page.evaluate(() => document.body.classList.contains('has-dash-welcome'))).toBe(present);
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
            await expect(unsetRow).toContainText('保存先が未設定のため');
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

        // イシュー#1062: 案内が在る間の印 (body の has-dash-welcome) は js が付け外しする。案内が js の描き直しで出入りする時も、帯の行と印が案内と一致する
        test('本を取り込んで案内が消えると、帯の「保存先が未設定」が出る', async ({ page, browserName }) => {
            test.skip(browserName !== 'chromium', '貼り付けの取り込みは PC だけに出る (C-248)。iPhone 相当は次の編集の1本が見る');
            await page.goto('index.html');
            await waitForAppLoaded(page);
            await expectWelcomeInSync(page, true);
            await page.locator('#dashboard-welcome button[data-dw="import"]').click();
            await openImportData(page);
            await page.locator('#kindle-paste-input').fill(JSON.stringify([{ title: '取り込んだ本', authors: '見本 太郎', acquiredTime: 1700000004000, readStatus: 'UNKNOWN', asin: 'B0M1062001', productImage: '' }]));
            await page.locator('#import-from-paste').click();
            await expectAllPicked(page);
            await page.locator('#import-selected-books').click();
            await expect(page.locator('#import-results')).toContainText('冊を取り込みました。');
            await expectWelcomeInSync(page, false);
        });

        test('ホームの編集に入ると案内が消えて帯の行が出て、終えると案内だけに戻る', async ({ page }) => {
            await page.addInitScript(() => localStorage.setItem('bookshelf.flag.homeLayoutOps', '0')); // 編集モードが在る形
            await page.goto('index.html');
            await waitForAppLoaded(page);
            await expectWelcomeInSync(page, true);
            await page.locator('#dashboard-edit-toggle').click();
            await expectWelcomeInSync(page, false);
            await page.locator('#dashboard-edit-done').click();
            await expectWelcomeInSync(page, true);
        });
    });
}

// U-3(a): 検索 (⌘K) で「本棚」と打つと、名前に「本棚」を含む本棚だけでなく、本棚を全部出す (種類の名前として読む)。
test.describe('U-3(a) 検索で「本棚」と打つと本棚を全部出す', () => {
    test.use({ viewport: { width: 1280, height: 800 } });
    test('「本棚」で本棚が全部並び、選ぶとその本棚が開く。名前の部分一致は今のまま', async ({ page }) => {
        await boot(page);
        const shelfCount = await page.evaluate(() => window.bookshelf.userData.bookshelves.length);
        expect(shelfCount).toBeGreaterThan(10);
        // 本棚の欄に並んだ行の数を、画面の結果の並び (見出し「本棚」の後ろ・次の見出しの前) から数える
        const shelfRows = () => page.evaluate(() => {
            let g = null; const out = [];
            for (const el of document.querySelectorAll('#cmdk-results > *')) {
                if (el.classList.contains('cmdk-group')) g = el.dataset.group;
                else if (el.classList.contains('cmdk-item') && g === '本棚') out.push(el.textContent.replace(/\s+/g, ' ').trim());
            }
            return out;
        });
        await page.keyboard.press('Control+k');
        await expect(page.locator('#cmdk-input')).toBeVisible();
        await page.locator('#cmdk-input').fill('本棚');
        await expect.poll(async () => (await shelfRows()).length).toBe(shelfCount);
        // 名前の部分一致は今のまま (「SF」は SF を含む本棚だけ)
        await page.locator('#cmdk-input').fill('SF');
        await expect.poll(async () => { const r = await shelfRows(); return r.length > 0 && r.length < shelfCount && r.every((t) => t.includes('SF')); }).toBe(true);
        // 「本棚」に戻して、並んだ本棚を押すとその本棚が開く
        await page.locator('#cmdk-input').fill('本棚');
        await expect.poll(async () => (await shelfRows()).length).toBe(shelfCount);
        const target = page.locator('#cmdk-results .cmdk-item', { hasText: '漫画' }).first();
        await target.click();
        await expect(page.locator('#command-palette')).toBeHidden();
        await expect(page.locator('body')).toHaveClass(/app-view-bookshelf/);
    });
});

// #824 step6（ハヘロ 2026-12-06）: 「本棚一覧」という画面は無い＝コマンドの表示名は「ホームへ」だけ。別名「本棚一覧」で当たるのは残す。
test.describe('検索のコマンド「ホームへ」', () => {
    test.use({ viewport: { width: 1280, height: 800 } });
    test('表示名は「ホームへ」で、「本棚一覧」と打っても当たり、選ぶとホームへ戻る', async ({ page }) => {
        await boot(page);
        await page.evaluate(() => window.bookshelf.switchBookshelf(window.bookshelf.userData.bookshelves.find((b) => b.isSpecial).id));
        await expect(page.locator('body')).toHaveClass(/app-view-bookshelf/);
        await page.keyboard.press('Control+k');
        await expect(page.locator('#cmdk-input')).toBeVisible();
        await page.locator('#cmdk-input').fill('ホーム');
        await expect(page.locator('#cmdk-results .cmdk-item', { hasText: 'ホームへ' })).toHaveCount(1);
        await expect(page.locator('#cmdk-results .cmdk-item', { hasText: '本棚一覧' })).toHaveCount(0);
        await page.locator('#cmdk-input').fill('本棚一覧');
        const home = page.locator('#cmdk-results .cmdk-item', { hasText: 'ホームへ' });
        await expect(home).toHaveCount(1);
        await home.click();
        await expect(page.locator('#command-palette')).toBeHidden();
        await expect(page.locator('body')).not.toHaveClass(/app-view-bookshelf/);
    });
});
