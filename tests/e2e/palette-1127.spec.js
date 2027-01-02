// イシュー#1127: 検索の窓 (⌘K) の字・件数・消す口・閉じる口・キーボードと、ホームの「すべて見る」で絞った時の条件の札
// (設計書24 K-5 の 外70・外71・候111・候112・目11・目12・目20・目25)。chromium と webkit (iPhone 相当) の両方で流す。
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { test, expect } from './helpers/test-base.js';
import { bootWithPluginStore, loadedPluginIds, samplePlugin } from './helpers/plugin-store.js';

const books = Array.from({ length: 40 }, (_, i) => ({
    asin: `B0PL${String(i).padStart(6, '0')}`, title: i < 31 ? `見本の本 ${i}` : `別の題 ${i}`, authors: i % 10 === 4 || i === 1 || i === 2 ? '霧島 透' : `著者 ${i % 7}`,
    acquiredTime: 1700000000000 + i * 1000, readStatus: 'UNKNOWN', productImage: '', source: 'fixture', addedDate: 1700000000000,
}));
const memoNotes = Object.fromEntries(books.slice(0, 8).map((b) => [b.asin, { memo: 'めも' }]));

async function boot(page, { width = 390, height = 844, plugins = {} } = {}) {
    await page.setViewportSize({ width, height });
    // 本物のキーボードは出ない＝visualViewport を偽物に替えて縮める (widget-settings-kb-941.spec.js と同じ作り)
    await page.addInitScript(() => {
        class FakeVisualViewport extends EventTarget {
            constructor() { super(); this.height = window.innerHeight; this.offsetTop = 0; this.width = window.innerWidth; this.offsetLeft = 0; this.pageTop = 0; this.scale = 1; }
        }
        Object.defineProperty(window, 'visualViewport', { value: new FakeVisualViewport(), configurable: true });
    });
    await bootWithPluginStore(page, { books, plugins, files: {
        'private/main.json': JSON.stringify({ home: { widgets: [{ id: 'memo-books', span: 12 }] } }),
        'private/notes.json': JSON.stringify({ notes: memoNotes }),
        'private/bookshelves.json': JSON.stringify({ bookshelves: [
            { internalId: 'plall001', slug: 'all', name: 'すべて', isSpecial: true }, { internalId: 'pl1127s1', slug: 'shelf-a', name: '夜の 本棚' }] }),
        'private/bookshelves/shelf-a.json': JSON.stringify({ books: books.slice(0, 10).map((b) => b.asin) }),
    } });
    if (Object.keys(plugins).length) await expect.poll(() => loadedPluginIds(page), { timeout: 30_000 }).toEqual(expect.arrayContaining(Object.keys(plugins)));
}
const pal = (page) => page.locator('#command-palette');
const input = (page) => page.locator('#cmdk-input');
const groups = (page) => page.locator('#cmdk-results .cmdk-group');
const bookRows = (page) => page.locator('#cmdk-results .cmdk-item', { hasText: /見本の本|別の題/ });
async function open(page) {
    await page.keyboard.press('Control+k');
    await expect(pal(page)).toBeVisible();
    await expect(input(page)).toBeFocused();
}
const setVV = (page, kb, top = 0) => page.evaluate(([kb, top]) => {
    const vv = window.visualViewport; vv.height = window.innerHeight - kb; vv.offsetTop = top; vv.dispatchEvent(new Event('resize'));
}, [kb, top]);
const panelBox = (page) => page.locator('.cmdk-panel').evaluate((e) => ({ top: e.offsetTop, bottom: e.offsetTop + e.offsetHeight }));

test('著者名は、空白なし・全角の空白・半角の空白のどれでも同じ6冊。本棚とコマンドも空白と全角を区別しない', async ({ page }) => {
    await boot(page);
    await open(page);
    for (const q of ['霧島透', '霧島　透', '霧島 透']) {
        await input(page).fill(q);
        await expect(bookRows(page)).toHaveCount(6);
        await expect(groups(page)).toHaveText(['本 6件']);
    }
    await input(page).fill('夜の本棚');
    await expect(groups(page)).toHaveText(['本棚 1件']);
    // ［本を取り込む］の行は、スマホ (端末の名乗りで決まる) には無い (イシュー#1180・ADR-280)。どちらの端末でも、全角の英字で当たる行を見る
    const sp = await page.evaluate(() => /iPhone|iPad|iPod|Android/.test(navigator.userAgent));
    await input(page).fill('ＫＩＮＤＬＥの本を');
    await expect(groups(page)).toHaveText(sp ? [] : ['コマンド 1件']);
    await input(page).fill('ＥＸＣＬＵＳＩＯＮ');
    await expect(groups(page)).toHaveText(['コマンド 1件']);
});

test('見出しに件数が付く。31冊目が在る時だけ「30件まで表示」', async ({ page }) => {
    await boot(page);
    await open(page);
    // どの群も、見出しの数が下に並んだ行の数と同じ (コマンド・プラグイン・本棚)
    const seen = await page.locator('#cmdk-results').evaluate((box) => {
        const out = [];
        for (const el of box.children) {
            if (el.classList.contains('cmdk-group')) out.push({ name: el.dataset.group, text: el.textContent, n: 0 });
            else out[out.length - 1].n++;
        }
        return out;
    });
    expect(seen.map((g) => g.name)).toEqual(['コマンド', 'プラグイン', '本棚']);
    expect(seen.map((g) => g.text)).toEqual(seen.map((g) => `${g.name} ${g.n}件`));
    await input(page).fill('見本の本'); // 31冊
    await expect(groups(page)).toHaveText(['本 30件まで表示']);
    await expect(bookRows(page)).toHaveCount(30);
    await input(page).fill('見本の本 1'); // 1・10〜19
    await expect(groups(page)).toHaveText(['本 11件']);
    await page.evaluate(() => { window.bookshelf.books.pop(); }); // 別の題を1冊減らしても変わらない
    await input(page).fill('別の題');
    await expect(groups(page)).toHaveText(['本 8件']);
});

test('ちょうど30冊の時は「30件」', async ({ page }) => {
    await boot(page);
    await page.evaluate(() => { window.bookshelf.books = window.bookshelf.books.filter((b) => !b.title.endsWith('の本 30')); });
    await open(page);
    await input(page).fill('見本の本');
    await expect(groups(page)).toHaveText(['本 30件']);
});

for (const width of [320, 390, 1280]) {
    test(`幅${width}：窓が左右とも切れない。× は字が在る間だけ。0件から字を消せて、欄のフォーカスが残る`, async ({ page }) => {
        await boot(page, { width });
        await open(page);
        const x = page.locator('#cmdk-input-clear');
        const close = page.locator('#cmdk-close');
        await expect(input(page)).toHaveAttribute('placeholder', 'すべての本・本棚・操作を検索');
        await expect(x).toBeHidden();
        if (width <= 900) {
            // 字がボタンの上下の真ん中に在る
            expect(await close.evaluate((b) => { const r = document.createRange(); r.selectNodeContents(b); const t = r.getBoundingClientRect(), o = b.getBoundingClientRect(); return Math.abs((t.top + t.bottom) - (o.top + o.bottom)) / 2; })).toBeLessThan(1.5);
            await expect(close).toBeVisible();
            await expect(page.locator('.cmdk-esc-kbd')).toBeHidden();
        } else { await expect(close).toBeHidden(); await expect(page.locator('.cmdk-esc-kbd')).toBeVisible(); }
        const p = await page.locator('.cmdk-panel').boundingBox();
        expect(p.x).toBeGreaterThanOrEqual(8);
        expect(p.x + p.width).toBeLessThanOrEqual(width - 8);
        expect(await page.locator('.cmdk-panel').evaluate((e) => [...e.querySelectorAll('.cmdk-input-row, .cmdk-results')].filter((n) => n.scrollWidth > n.clientWidth).length)).toBe(0);
        // 欄の案内の字が、欄の幅に入っている
        expect(await input(page).evaluate((el) => {
            const c = document.createElement('canvas').getContext('2d'); const s = getComputedStyle(el, '::placeholder'); const own = getComputedStyle(el);
            c.font = `${s.fontSize} ${own.fontFamily}`;
            return el.clientWidth - parseFloat(own.paddingLeft) - parseFloat(own.paddingRight) - c.measureText(el.placeholder).width;
        })).toBeGreaterThanOrEqual(0);
        await input(page).fill('どこにも無い字');
        await expect(page.locator('.cmdk-empty')).toContainText('該当なし');
        await page.locator('.cmdk-empty button', { hasText: '検索の語を消去' }).click();
        await expect(input(page)).toHaveValue('');
        await expect(input(page)).toBeFocused();
        await expect(groups(page).first()).toBeVisible();
        await input(page).fill('見本');
        await expect(x).toBeVisible();
        await x.click();
        await expect(input(page)).toHaveValue('');
        await expect(input(page)).toBeFocused();
        await expect(x).toBeHidden();
        if (width <= 900) { await close.click(); await expect(pal(page)).toBeHidden(); }
    });
}

test('× にフォーカスが在る時も、Esc で窓が閉じる', async ({ page }) => {
    await boot(page, { width: 1280 });
    await open(page);
    await input(page).fill('見本');
    await page.keyboard.press('Tab');
    await expect(page.locator('#cmdk-input-clear')).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(pal(page)).toBeHidden();
});

test('キーボードが出ている間、窓の下端がキーボードの上端より下へ出ない。引っ込むと戻る', async ({ page }) => {
    await boot(page);
    await open(page);
    await input(page).fill('見本の本');
    const before = await panelBox(page);
    const kbTop = 844 - 336;
    expect(before.bottom).toBeGreaterThan(kbTop); // 何もしなければ隠れる長さ
    await setVV(page, 336);
    const at = await panelBox(page);
    expect(at.bottom).toBeLessThanOrEqual(kbTop);
    expect(at.top).toBeCloseTo(before.top, -0.5);
    await page.locator('#cmdk-results .cmdk-item').last().scrollIntoViewIfNeeded();
    const last = await page.locator('#cmdk-results .cmdk-item').last().boundingBox();
    expect(last.y + last.height).toBeLessThanOrEqual(kbTop); // 最後の行まで送って見える
    // ブラウザが画面ごと上へ寄せた時も、欄と下端が見える範囲の中
    await setVV(page, 336, 120);
    const moved = await panelBox(page);
    expect(moved.top).toBeGreaterThanOrEqual(120);
    expect(moved.bottom).toBeLessThanOrEqual(120 + kbTop);
    await setVV(page, 0);
    expect(await panelBox(page)).toEqual(before);
});

test('横向きのように残りが少ない時も、窓が見える範囲に収まる', async ({ page }) => {
    await boot(page, { width: 844, height: 390 });
    await open(page);
    await input(page).fill('見本の本');
    await setVV(page, 210);
    const b = await panelBox(page);
    expect(b.top).toBeGreaterThanOrEqual(0);
    expect(b.bottom).toBeLessThanOrEqual(180);
    await expect(input(page)).toBeInViewport({ ratio: 1 });
});

test('どの道で閉じても、キーボードの見張りが残らない', async ({ page }) => {
    await boot(page);
    const ways = {
        閉じる: () => page.locator('#cmdk-close').click(),
        Esc: () => page.keyboard.press('Escape'),
        戻る: () => page.goBack(),
        本棚を選ぶ: async () => { await input(page).fill('夜の本棚'); await page.keyboard.press('Enter'); }, // 段を引き継ぐ静かな閉じ方
    };
    for (const [name, close] of Object.entries(ways)) {
        await open(page);
        await setVV(page, 336);
        expect((await page.locator('.cmdk-panel').getAttribute('style')) || '', name).toContain('max-height');
        await close();
        await expect(pal(page), name).toBeHidden();
        await setVV(page, 300); // 閉じた後に高さが変わっても、窓の値を書かない
        expect((await page.locator('.cmdk-panel').getAttribute('style')) || '', name).not.toContain('max-height');
        await setVV(page, 0);
    }
});

// ===== ホームの「すべて見る」 =====
const cards = (page) => page.locator('#bookshelf .book-item');
const band = (page) => page.locator('#shelf-cond');
const tags = (page) => page.locator('#shelf-cond .sc-tag');
const seeAll = (page) => page.locator('.wp-more[data-kind="memo"]').first().click();
async function search(page, text) {
    if (!(await page.locator('#search-input').isVisible())) await page.locator('#toggle-search').click();
    await page.locator('#search-input').fill(text);
    await page.keyboard.press('Escape');
}

for (const width of [390, 1280]) {
    test(`幅${width}：「すべて見る」で絞ると札が出て、× はその絞りだけを外す。［すべて解除］は両方外す`, async ({ page }) => {
        await boot(page, { width, plugins: { 'widget-pack': samplePlugin('widget-pack') } });
        await seeAll(page);
        await expect(cards(page)).toHaveCount(8);
        await expect(tags(page)).toHaveText(['メモを書いた本']);
        await expect(page.locator('#shelf-cond-count')).toHaveText('8冊／40冊');
        await search(page, '霧島透'); // メモの8冊の中では 1・2・4 の3冊
        await expect(cards(page)).toHaveCount(3);
        if (width > 900) {
            await expect(tags(page)).toHaveText(['検索「霧島透」', 'メモを書いた本']);
        } else { // スマホの幅には2つ並ばない＝1つ目と「ほか1件」。1つ目を外すと札が出る
            await expect(tags(page)).toHaveText(['検索「霧島透」']);
            await expect(page.locator('#shelf-cond .sc-more')).toHaveText('ほか1件');
            await page.getByRole('button', { name: '検索「霧島透」を解除', exact: true }).click();
            await expect(tags(page)).toHaveText(['メモを書いた本']);
            await expect(cards(page)).toHaveCount(8);
        }
        await page.getByRole('button', { name: 'メモを書いた本を解除', exact: true }).click();
        if (width > 900) {
            await expect(tags(page)).toHaveText(['検索「霧島透」']);
            await expect(cards(page)).toHaveCount(6);
            await page.locator('#shelf-cond .sc-all').click();
        }
        await expect(cards(page)).toHaveCount(40);
        await page.locator(width < 700 ? '[data-mobile-nav="home"]' : '.sidebar-brand').click();
        await seeAll(page);
        await search(page, '霧島透');
        await expect(cards(page)).toHaveCount(3);
        await page.locator('#shelf-cond .sc-all').click();
        await expect(cards(page)).toHaveCount(40);
        await expect(band(page)).toBeHidden();
        await expect(page.locator('[data-header-item="plugin:widget-pack-filter-btn"]')).toHaveCount(0); // 頭の解除のボタンも消える
    });
}

test('名前を渡さない古い版のウィジェットでも、絞りが効き、札から外せる', async ({ page }) => {
    const old = (name) => readFileSync(fileURLToPath(new URL(`../fixtures/widget-pack-0.6.0/${name}`, import.meta.url)), 'utf8');
    await boot(page, { plugins: { 'widget-pack': { 'manifest.json': old('manifest.json'), 'index.js': old('index.js') } } });
    await seeAll(page);
    await expect(cards(page)).toHaveCount(8);
    await expect(tags(page)).toHaveText(['プラグインの絞り込み']);
    await page.locator('#shelf-cond .sc-x').click();
    await expect(cards(page)).toHaveCount(40);
    await expect(band(page)).toBeHidden();
});
