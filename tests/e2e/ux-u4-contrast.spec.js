// U-4: 罫線色トークン (--line/--line2) を文字色に流用していた6箇所の再発防止回帰テスト
//  - コントラスト比は目視ではなく getComputedStyle(実背景/実文字色) から WCAG 相対輝度式で実測する
//  - ライト(既定)とダーク(dark-theme プラグイン)の両方で検証する (片方だけ通る配色が典型的な穴)
import { test, expect } from './helpers/test-base.js';
import { bootWithPluginStore } from './helpers/plugin-store.js';
import { pressAddShelf } from './helpers/add-shelf.js';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { shelfEditor, leaveShelves } from './helpers/shelves-page.js';

const here = dirname(fileURLToPath(import.meta.url));
const fixtureUserData = readFileSync(join(here, '../fixtures/fixture-userdata.json'), 'utf-8');
const fixtureLibrary = readFileSync(join(here, '../fixtures/fixture-library.json'), 'utf-8');

const TEXT_MIN = 4.5; // WCAG AA 本文
const UI_MIN = 3.0;   // WCAG AA UI部品・装飾アイコン

async function bootApp(page) {
    const errors = [];
    page.on('console', (msg) => { if (msg.type() === 'error') errors.push(msg.text()); });
    page.on('pageerror', (err) => errors.push(String(err)));
    await page.addInitScript(([userData, library]) => {
        localStorage.setItem('virtualBookshelf_userData', userData);
        localStorage.setItem('virtualBookshelf_library', library);
        localStorage.setItem('bookshelf_sync', JSON.stringify({ method: 'local' }));
    }, [fixtureUserData, fixtureLibrary]);
    await page.goto('index.html');
    await page.waitForFunction(() => window.bookshelf && window.bookshelf.userData && (window.bookshelf.books || []).length > 0);
    await page.evaluate(() => { window.bookshelf.saveUserData = async () => {}; });
    return errors;
}

// getComputedStyle の color を実際の背景 (親を遡って最初の不透明背景) に対して比較し、
// WCAG 相対輝度式でコントラスト比を返す。
// line: 枠の線の濃さを、箱の外の地に対して見る。own: 部品が自分の地を持つ (塗りのボタン・押している印) 時に、その地に対して見る。
async function contrastOf(locator, { line = false, own = false } = {}) {
    return locator.evaluate((el, { line, own }) => {
        const parseRgb = (str) => {
            const m = str.match(/rgba?\(([^)]+)\)/);
            if (!m) return null;
            const parts = m[1].split(',').map((s) => parseFloat(s.trim()));
            return { r: parts[0], g: parts[1], b: parts[2], a: parts.length > 3 ? parts[3] : 1 };
        };
        const relLum = ({ r, g, b }) => {
            const f = (c) => { c /= 255; return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4); };
            return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
        };
        const ratio = (c1, c2) => {
            const L1 = relLum(c1), L2 = relLum(c2);
            const [hi, lo] = L1 > L2 ? [L1, L2] : [L2, L1];
            return (hi + 0.05) / (lo + 0.05);
        };
        const findBg = (start) => {
            let node = start;
            while (node) {
                const bg = parseRgb(getComputedStyle(node).backgroundColor);
                if (bg && bg.a > 0) return bg;
                node = node.parentElement;
            }
            return { r: 255, g: 255, b: 255, a: 1 }; // フォールバック (通常到達しない)
        };
        const color = parseRgb(line ? getComputedStyle(el).borderTopColor : getComputedStyle(el).color);
        const bg = findBg(own ? el : el.parentElement || el);
        return Number(ratio(color, bg).toFixed(2));
    }, { line, own });
}

async function enableDarkTheme(page) {
    // dark-theme は標準同梱プラグイン (STANDARD_PLUGIN_IDS)。実際の CSS 変数上書き注入経路を通すため
    // プラグインモジュールを動的 import し、実 activate() を呼んで body.plugin-dark を有効化する。
    await page.evaluate(async () => {
        const mod = await import('/plugins-sample/dark-theme/index.js');
        const api = window.bookshelf.pluginAPI.forPlugin('dark-theme');
        mod.activate(api, { id: 'dark-theme' });
        localStorage.setItem('plugin-dark-theme:on', '1');
        document.body.classList.add('plugin-dark');
    });
    await expect(page.locator('body')).toHaveClass(/plugin-dark/);
    // .icon-picker-cell 等は `transition: background 0.1s` を持つため、変数切替直後は
    // getComputedStyle().backgroundColor がまだ旧値を返す (トランジション未開始分)。実測前に待つ。
    await page.waitForTimeout(150);
}

test.describe('U-4: --line/--line2 文字色流用の再発防止 (実測)', () => {

    test('detail-placeholder: 右ペイン初期表示のテキストが AA(4.5) を満たす (ライト/ダーク)', async ({ page }) => {
        await bootApp(page);
        const placeholder = page.locator('.detail-placeholder p').last();
        await expect(placeholder).toBeVisible();
        const light = await contrastOf(placeholder);
        expect(light, `light detail-placeholder=${light}`).toBeGreaterThanOrEqual(TEXT_MIN);

        await enableDarkTheme(page);
        const dark = await contrastOf(placeholder);
        expect(dark, `dark detail-placeholder=${dark}`).toBeGreaterThanOrEqual(TEXT_MIN);
    });

    test('icon-picker-direct-hint / icon-picker-cell-name: アイコンピッカー内テキストが AA(4.5) を満たす (通常/hover・ライト/ダーク)', async ({ page }) => {
        await bootApp(page);

        // 実際のユーザ経路: 本棚を新規作成→アイコン選択トリガをクリックしてピッカーを開く
        await pressAddShelf(page);
        await expect(shelfEditor(page)).toBeVisible();
        await page.locator('#bookshelf-icon-trigger').click();
        const modal = page.locator('#icon-picker-modal');
        await expect(modal).toHaveClass(/show/);

        const hint = page.locator('.icon-picker-direct-hint').first();
        await expect(hint).toBeVisible();
        const cellName = page.locator('.icon-picker-cell-name').first();
        await expect(cellName).toBeVisible();

        // ライト・通常状態
        let hintRatio = await contrastOf(hint);
        let cellRatio = await contrastOf(cellName);
        expect(hintRatio, `light hint=${hintRatio}`).toBeGreaterThanOrEqual(TEXT_MIN);
        expect(cellRatio, `light cell-name normal=${cellRatio}`).toBeGreaterThanOrEqual(TEXT_MIN);

        // ライト・hover状態 (背景が --line2 に変わる面)
        await cellName.locator('..').hover();
        cellRatio = await contrastOf(cellName);
        expect(cellRatio, `light cell-name hover=${cellRatio}`).toBeGreaterThanOrEqual(TEXT_MIN);

        // ダークに切替 (モーダルは開いたまま body.plugin-dark を付与)
        await enableDarkTheme(page);
        hintRatio = await contrastOf(hint);
        expect(hintRatio, `dark hint=${hintRatio}`).toBeGreaterThanOrEqual(TEXT_MIN);
        cellRatio = await contrastOf(cellName);
        expect(cellRatio, `dark cell-name normal=${cellRatio}`).toBeGreaterThanOrEqual(TEXT_MIN);
        await cellName.locator('..').hover();
        cellRatio = await contrastOf(cellName);
        expect(cellRatio, `dark cell-name hover=${cellRatio}`).toBeGreaterThanOrEqual(TEXT_MIN);
    });

    test('本を選択している時の帯: 字は AA(4.5)、枠のあるボタンの線は 3.0 を満たす (0冊・選択中・小窓・ライト/ダーク, イシュー#1125)', async ({ page }) => {
        await bootApp(page);
        await page.evaluate(() => window.bookshelf.switchBookshelf('all'));
        await page.locator('#toggle-select-mode').click();
        const seen = {};
        const text = async (name, loc, opt) => { const v = await contrastOf(loc, opt); seen[name] = v; expect.soft(v, `${name}=${v}`).toBeGreaterThanOrEqual(TEXT_MIN); };
        const line = async (name, loc) => { const v = await contrastOf(loc, { line: true }); seen[name] = v; expect.soft(v, `${name}=${v}`).toBeGreaterThanOrEqual(UI_MIN); };
        for (const theme of ['light', 'dark']) {
            if (theme === 'dark') await enableDarkTheme(page);
            await expect(page.locator('#bulk-count')).toHaveText('0冊');
            await text(`${theme} 0冊の件数`, page.locator('#bulk-count'));
            await text(`${theme} 0冊の案内`, page.locator('#bulk-note'));
            await page.locator('#bookshelf .book-item').first().click();
            await expect(page.locator('#bulk-count')).toHaveText('1冊を選択中');
            await page.mouse.move(0, 0);
            await page.waitForTimeout(200); // 地の色の移り変わり (transition) が終わるのを待つ
            await text(`${theme} 件数`, page.locator('#bulk-count'));
            await text(`${theme} 本棚に追加`, page.locator('#bulk-add-shelf'), { own: true });
            await text(`${theme} 除外`, page.locator('#bulk-exclude'), { own: true });
            await line(`${theme} 除外の線`, page.locator('#bulk-exclude'));
            await text(`${theme} すべて選択`, page.locator('#bulk-all'));
            await text(`${theme} 終了`, page.locator('#bulk-end'));
            await text(`${theme} 入口`, page.locator('#toggle-select-mode'), { own: true });
            await page.locator('#bulk-add-shelf').click();
            await text(`${theme} 小窓の本棚を追加`, page.locator('#bulk-shelf-new'), { own: true });
            await page.keyboard.press('Escape');
            await page.locator('#bookshelf .book-item').first().click();
        }
        console.log(`[帯の濃さ] ${JSON.stringify(seen)}`);
    });

    test('効いている条件の帯と絞り込みの面: 字は AA(4.5)、×の印と、枠のある部品の線は 3.0 を満たす (ライト/ダーク, イシュー#1127)', async ({ page }) => {
        await page.setViewportSize({ width: 1280, height: 800 });
        await bootApp(page);
        await page.evaluate(() => window.bookshelf.switchBookshelf('all'));
        const seen = {};
        const text = async (name, loc, opt) => { const v = await contrastOf(loc, opt); seen[name] = v; expect.soft(v, `${name}=${v}`).toBeGreaterThanOrEqual(TEXT_MIN); };
        const line = async (name, loc) => { const v = await contrastOf(loc, { line: true }); seen[name] = v; expect.soft(v, `${name}=${v}`).toBeGreaterThanOrEqual(UI_MIN); };
        // 画面の操作で効かせる: 検索 → 評価。札が並ぶ形と、入らずに「ほかN件」になる形の両方を見る
        const word = async (v) => {
            if (!(await page.locator('#search-input').isVisible())) await page.locator('#toggle-search').click();
            await page.locator('#search-input').fill(v);
            await page.keyboard.press('Escape');
        };
        const settle = async () => { await page.mouse.move(0, 0); await page.waitForTimeout(200); }; // 地の色の移り変わりが終わるのを待つ
        const cond = page.locator('#shelf-cond');
        const panel = page.locator('#filter-popover');
        await page.locator('#toggle-filter').click();
        await page.locator('#rating-seg .rseg[data-rating="0"]').click();
        await page.keyboard.press('Escape');
        for (const theme of ['light', 'dark']) {
            if (theme === 'dark') await enableDarkTheme(page);
            await word('a');
            await expect(cond.locator('.sc-tag')).toHaveCount(2);
            await settle();
            await text(`${theme} 冊数`, page.locator('#shelf-cond-count'));
            await text(`${theme} 札の字`, cond.locator('.sc-label').first());
            await text(`${theme} ×の印`, cond.locator('.sc-x').first());
            await text(`${theme} すべて解除`, cond.locator('.sc-all'));
            await word('長い検索の字'.repeat(20));
            await expect(cond.locator('.sc-more')).toHaveText('ほか1件');
            await settle();
            await text(`${theme} ほかN件`, cond.locator('.sc-more'), { own: true });
            await page.locator('#toggle-filter').click();
            await expect(panel).toBeVisible();
            await settle();
            await line(`${theme} 評価の枠の線`, page.locator('#rating-seg'));
            await text(`${theme} 面のすべて解除`, page.locator('#filter-reset-all'), { own: true });
            await line(`${theme} 面のすべて解除の線`, page.locator('#filter-reset-all'));
            await text(`${theme} 表示項目を選択`, page.locator('#filter-items-open'), { own: true });
            await line(`${theme} 表示項目を選択の線`, page.locator('#filter-items-open'));
            await page.keyboard.press('Escape');
            // 帯の上の線と面の外枠は、領域の区切り (--line)。押す部品の形を示す線ではないので、値を残すだけにする
            seen[`${theme} 面の外枠`] = await contrastOf(panel, { line: true });
            seen[`${theme} 帯の上の区切り`] = await contrastOf(cond, { line: true });
        }
        console.log(`[条件の帯の濃さ] ${JSON.stringify(seen)}`);
    });

    test('右上の「…」のメニュー・「本の追加が必要です」・左の列の下のボタン: 字は AA(4.5) を満たす (ライト/ダーク, イシュー#1129)', async ({ page }) => {
        await page.setViewportSize({ width: 1280, height: 800 });
        // 左の列の下のボタンは標準プラグインが足すので、保存先の模擬から起動する。0冊の本棚と、暗い配色への切り替えは画面の操作で
        await bootWithPluginStore(page, { files: {
            'private/bookshelves.json': JSON.stringify({ bookshelves: [
                { internalId: 'psall001', slug: 'all', name: 'すべて', isSpecial: true },
                { internalId: 'u41129a', slug: 'novel', name: '小説', parent: 'psall001' },
            ] }),
            'private/bookshelves/novel.json': JSON.stringify({ books: [] }),
        } });
        await page.locator('#sidebar-bookshelf-tree .tree-node[data-bookshelf-id="novel"] .bsr-label').click();
        await expect(page.locator('#shelf-empty-note')).toBeVisible();
        const seen = {};
        const text = async (name, loc, opt) => { const v = await contrastOf(loc, opt); seen[name] = v; expect.soft(v, `${name}=${v}`).toBeGreaterThanOrEqual(TEXT_MIN); };
        const settle = async () => { await page.mouse.move(0, 0); await page.waitForTimeout(250); }; // 地の色の移り変わりが終わるのを待つ
        const menu = page.locator('#shelf-more-menu');
        const feet = page.locator('.sidebar-utility .plugin-ui-button');
        await expect(feet).toHaveText(['ダークテーマ', 'シリーズまとめ']);
        for (const theme of ['light', 'dark']) {
            if (theme === 'dark') {
                await feet.first().click();
                await expect(page.locator('body')).toHaveClass(/plugin-dark/);
            }
            await settle();
            await text(`${theme} 本の追加が必要です`, page.locator('#shelf-empty-note'));
            await page.locator('#shelf-more').click();
            await expect(menu).toBeVisible();
            await settle();
            await text(`${theme} メニューの行`, menu.locator('[data-act="shelf-edit"]'), { own: true });
            await text(`${theme} 本棚を削除`, menu.locator('[data-act="shelf-delete"]'), { own: true });
            await menu.locator('[data-act="shelf-delete"]').hover();
            await page.waitForTimeout(250);
            await text(`${theme} 本棚を削除 (載せた時)`, menu.locator('[data-act="shelf-delete"]'), { own: true });
            await page.keyboard.press('Escape');
            await expect(menu).toHaveCount(0);
            await expect(feet.first()).toBeVisible();
            const n = await feet.count();
            for (let i = 0; i < n; i++) {
                const b = feet.nth(i);
                const name = (await b.innerText()).trim();
                await settle();
                await text(`${theme} 下のボタン ${name} (${await b.getAttribute('aria-pressed')})`, b, { own: true });
                await b.hover();
                await page.waitForTimeout(250);
                await text(`${theme} 下のボタン ${name} (載せた時)`, b, { own: true });
            }
        }
        console.log(`[本棚の右上と左の列の濃さ] ${JSON.stringify(seen)}`);
    });

    test('widget-grip: ダッシュボード編集モードのグリップが UI部品基準(3.0)を満たす (ライト/ダーク)', async ({ page }) => {
        await bootApp(page);
        // 新しい形(既定)は編集モードに入らずにつまみが出ている
        const grip = page.locator('.widget-grip').first();
        await expect(grip).toBeVisible();

        const light = await contrastOf(grip);
        expect(light, `light widget-grip=${light}`).toBeGreaterThanOrEqual(UI_MIN);

        await enableDarkTheme(page);
        const dark = await contrastOf(grip);
        expect(dark, `dark widget-grip=${dark}`).toBeGreaterThanOrEqual(UI_MIN);
    });

    test('bookshelf-empty .bse-icon: 0冊本棚の装飾アイコンが装飾基準(3.0)を満たす (ライト/ダーク)', async ({ page }) => {
        await bootApp(page);

        // 実際のユーザ経路: 新規本棚を作成 (0冊) → そのまま画面遷移して空状態を表示
        await pressAddShelf(page);
        await page.locator('#bookshelf-name').fill('U4空本棚');
        await leaveShelves(page);

        // 新規本棚は「すべての本」の子として作られる。直下が7つ以下なら初めから開いている (イシュー#1129)。閉じていれば開く。
        const closed = page.locator('#sidebar-bookshelf-tree .tree-node[data-bookshelf-id="all"][aria-expanded="false"] .tree-toggle');
        if (await closed.count()) await closed.click();
        await page.locator('#sidebar-bookshelf-tree .tree-node', { hasText: 'U4空本棚' }).click();
        const icon = page.locator('.bookshelf-empty .bse-icon');
        await expect(icon).toBeVisible();

        const light = await contrastOf(icon);
        expect(light, `light bse-icon=${light}`).toBeGreaterThanOrEqual(UI_MIN);

        await enableDarkTheme(page);
        const dark = await contrastOf(icon);
        expect(dark, `dark bse-icon=${dark}`).toBeGreaterThanOrEqual(UI_MIN);
    });

});

// イシュー#565 (#556 報告の3): --muted を最も暗いライト面で 4.5 以上に・ダークでは文字のアクセントを --accent-text へ。
// axe で不足だった代表 (サイドバーの見出し・プラン表示・本詳細の見出し) を実測で固定する。
test.describe('#565: 色トークン (--muted / --accent-text) のコントラスト (実測)', () => {
    test.use({ viewport: { width: 1280, height: 800 } });

    test('サイドバーの見出し・プラン表示・本詳細の見出しが AA(4.5) を満たす (ライト/ダーク)', async ({ page }) => {
        await bootApp(page);
        await page.evaluate(() => window.bookshelf.showBookDetail(window.bookshelf.books[0]));
        const targets = {
            'sidebar-section-title': page.locator('.sidebar-section-title > span').first(),
            'sidebar-account-plan': page.locator('#sidebar-account-plan'),
            'bd-meta-key': page.locator('.bd-meta-row .k').first(),
        };
        for (const theme of ['light', 'dark']) {
            if (theme === 'dark') await enableDarkTheme(page);
            for (const [name, loc] of Object.entries(targets)) {
                if (!(await loc.isVisible().catch(() => false))) continue;
                const r = await contrastOf(loc);
                expect(r, `${theme} ${name}=${r}`).toBeGreaterThanOrEqual(TEXT_MIN);
            }
        }
    });
});
