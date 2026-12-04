// 標準5個 (js/plugin-loader.js:20) と reading-goal の本物 (plugins-sample/<id>/index.js) を、
// 「起動→種→同じ起動で読込」の経路から通して、1個につき主な動きを1つずつ見る (イシュー#809 step1)。
// 保存先はハブの私的データ API の模擬 (helpers/plugin-store.js)。関数の直呼びで activate しない。
import { test, expect } from './helpers/test-base.js';
import { openPluginSettingsByClick } from './helpers/settings.js';
import { bootWithPluginStore, loadedPluginIds, samplePlugin, PLUGIN_STORE_BOOKS } from './helpers/plugin-store.js';
import { waitForBookMemoEditor, getBookMemoValue } from './helpers/book-memo.js';

const STANDARD_IDS = ['author-grouping', 'dark-theme', 'highlights-builtin', 'memo-templates', 'series-grouping'];

async function boot(page, opts = {}) {
    const mock = await bootWithPluginStore(page, opts);
    const want = [...STANDARD_IDS, ...Object.keys(opts.plugins || {})].sort();
    await expect.poll(() => loadedPluginIds(page), { timeout: 30_000 }).toEqual(want);
    await page.waitForFunction(() => {
        const loading = document.getElementById('loading');
        return window.bookshelf && !document.querySelector('.status-row.status-checking') && (!loading || loading.style.display === 'none');
    });
    return mock;
}

const openDetail = async (page, asin) => {
    await page.evaluate((a) => { location.hash = `#book/${a}`; }, asin);
    await expect(page.locator('#book-detail-pane')).toContainText(PLUGIN_STORE_BOOKS.find((b) => b.asin === asin).title);
};

// tests/e2e/ux-u4-contrast.spec.js の contrastOf の写し (文字色と、親を遡った最初の不透明な地)
async function contrastOf(locator) {
    return locator.evaluate((el) => {
        const parseRgb = (str) => {
            const m = str.match(/rgba?\(([^)]+)\)/);
            if (!m) return null;
            const p = m[1].split(',').map((s) => parseFloat(s.trim()));
            return { r: p[0], g: p[1], b: p[2], a: p.length > 3 ? p[3] : 1 };
        };
        const lum = ({ r, g, b }) => {
            const f = (c) => { c /= 255; return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4); };
            return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
        };
        let node = el; let bg = null;
        while (node) { const c = parseRgb(getComputedStyle(node).backgroundColor); if (c && c.a > 0) { bg = c; break; } node = node.parentElement; }
        bg = bg || { r: 255, g: 255, b: 255 };
        const L1 = lum(parseRgb(getComputedStyle(el).color)); const L2 = lum(bg);
        const [hi, lo] = L1 > L2 ? [L1, L2] : [L2, L1];
        return Number(((hi + 0.05) / (lo + 0.05)).toFixed(2));
    });
}

test.describe('標準プラグインの本物を起動の読込から通す (イシュー#809)', () => {
    test('author-grouping: 同じ著者の本の詳細に「この著者の他の蔵書」が出て、押すとその本の詳細へ移る', async ({ page }) => {
        await boot(page);
        await openDetail(page, 'B0PS000001');
        const sec = page.locator('#book-detail-pane .plugin-detail-section', { hasText: 'この著者の他の蔵書' });
        await expect(sec).toContainText('この著者の他の蔵書 (2)');
        await sec.locator('.ag-item[data-asin="B0PS000002"]').click();
        await expect(page.locator('#book-detail-pane')).toContainText('テスト漫画 2');
        await expect(page).toHaveURL(/#book\/B0PS000002/);
    });

    test('dark-theme: ヘッダーのボタンで暗色になり、再読込の後も保たれ、もう一度で戻る。暗色の本の詳細（所属本棚の木を含む）の文字が AA を満たす', async ({ page }) => {
        // 所属本棚の木に行が出るよう、自作の本棚「漫画」を1つ置く
        await boot(page, {
            files: {
                'private/bookshelves.json': JSON.stringify({ bookshelves: [
                    { internalId: 'psall001', slug: 'all', name: 'すべて', isSpecial: true },
                    { internalId: 'psmanga01', slug: 'manga', name: '漫画', parent: null }
                ] }),
                'private/bookshelves/manga.json': JSON.stringify({ books: ['B0PS000001'] })
            }
        });
        const btn = page.getByRole('button', { name: /ダーク/ }).first();
        await btn.click();
        await expect(page.locator('body')).toHaveClass(/plugin-dark/);
        await page.reload();
        await expect.poll(() => loadedPluginIds(page), { timeout: 30_000 }).toContain('dark-theme');
        await expect(page.locator('body')).toHaveClass(/plugin-dark/);
        // 暗色のまま、本の詳細 (所属本棚の木を含む 9月以降の面) の文字と地
        await openDetail(page, 'B0PS000001');
        await page.waitForTimeout(200);
        const title = page.locator('#book-detail-pane h2, #book-detail-pane .bd-title').first();
        expect(await contrastOf(title), '本の詳細の題').toBeGreaterThanOrEqual(4.5);
        const memo = page.locator('#book-detail-pane textarea.bd-textarea').first();
        expect(await contrastOf(memo), '短文メモ欄').toBeGreaterThanOrEqual(4.5);
        const treeName = page.locator('#book-detail-pane .bd-tree-row', { hasText: '漫画' }).first();
        await expect(treeName).toBeVisible();
        expect(await contrastOf(treeName), '所属本棚の木の行').toBeGreaterThanOrEqual(4.5);
        await page.getByRole('button', { name: /ダーク/ }).first().click();
        await expect(page.locator('body')).not.toHaveClass(/plugin-dark/);
    });

    test('dark-theme: 暗色のまま公開の記事一覧・記事エディタ・タグを選ぶ画面（9月以降の面）の文字と地が AA を満たす', async ({ page }) => {
        await boot(page);
        await page.getByRole('button', { name: /ダーク/ }).first().click();
        await expect(page.locator('body')).toHaveClass(/plugin-dark/);
        await page.getByRole('button', { name: '公開', exact: true }).first().click();
        // 格子の時 (#785) は説明 (.pp-hint) を隠す＝見える［新規作成］と、面の中の見える文字で測る
        const newBtn = page.locator('#art-new');
        await expect(newBtn).toBeVisible();
        await page.waitForTimeout(200);
        const measure = async (scope, label) => {
            const els = await page.locator(`${scope} :is(p, h2, h3, label, span.pp-list-btn-label, span.art-add-sheet-hd, span.art-tag-num):visible`).all();
            let n = 0;
            for (const el of els.slice(0, 8)) {
                const t = ((await el.textContent()) || '').trim();
                if (!t) continue;
                n += 1;
                expect(await contrastOf(el), `${label}の文字: ${t.slice(0, 20)}`).toBeGreaterThanOrEqual(4.5);
            }
            return n;
        };
        await measure('#art-list-view', '記事一覧');
        // 記事エディタ (art-tag-row-784.spec.js の開き方) → 題の下のタグの行 → タグを選ぶ画面
        await newBtn.click();
        await expect(page.locator('#art-edit-view')).toBeVisible();
        const edit = page.locator('#art-mode-edit');
        if (await edit.isVisible()) await edit.click();
        const row = page.locator('#art-tag-row');
        await expect(row).toBeVisible();
        await page.waitForTimeout(200);
        expect(await contrastOf(page.locator('#art-tag-row-val')), '記事エディタのタグの行').toBeGreaterThanOrEqual(4.5);
        await row.click();
        await expect(page.locator('#art-tag-sheet')).toBeVisible();
        await page.waitForTimeout(200);
        expect(await measure('#art-tag-sheet', 'タグを選ぶ画面'), 'タグを選ぶ画面で測った数').toBeGreaterThan(0);
        expect(await contrastOf(newBtn), '［新規作成］').toBeGreaterThanOrEqual(4.5);
    });

    test('highlights-builtin: data/index.json と HighlightsASCII を置いた本の詳細にハイライトが出て「他 N 件を表示」が開く。data の無い本では節が出ない (#818)', async ({ page }) => {
        const items = Array.from({ length: 8 }, (_, i) => `ハイライトの文の見本その${i + 1}です。十分な長さ。 — location: [${100 + i}]`);
        const md = `# テスト漫画 1\n\n## Highlights\n${items.join('\n---\n')}\n`;
        await boot(page, {
            files: {
                'plugins/highlights-builtin/data/index.json': JSON.stringify({ B0PS000001: 'test1.md' }),
                'plugins/highlights-builtin/data/HighlightsASCII/test1.md': md
            }
        });
        await openDetail(page, 'B0PS000001');
        const sec = page.locator('#book-detail-pane .plugin-detail-section', { hasText: 'ハイライト' });
        await expect(sec).toContainText('ハイライト (8)');
        const toggle = sec.locator('.hl-toggle');
        await expect(toggle).toBeVisible();
        await toggle.click();
        await expect(sec.locator('.hl-rest')).toBeVisible();
        await expect(sec).toContainText('その8');
        await openDetail(page, 'B0PS000004');
        await expect(page.locator('#book-detail-pane .plugin-detail-section', { hasText: 'ハイライト (' })).toHaveCount(0);
        // data の無い本では節を出さない (空の host は .plugin-detail-section:empty で枠ごと消える・#818 で直した)
        await expect(page.locator('#book-detail-pane .plugin-detail-section[data-plugin-section="highlights"]')).toBeHidden();
        await expect(page.locator('#book-detail-pane')).not.toContainText('この本のハイライトはありません');
    });

    test('series-grouping: ボタンで2巻以降が畳まれ冊数が変わり、検索・並べ替えと一緒でも数が合う', async ({ page }) => {
        await boot(page);
        // 「すべての本」の本棚を開く (active-filter.spec.js と同じ入口)
        await page.evaluate(() => {
            const all = (window.bookshelf.bookshelves || []).find((b) => b.isSpecial) || { internalId: 'psall001' };
            window.bookshelf.switchBookshelf(all.internalId || all.id);
        });
        const items = page.locator('#bookshelf .book-item');
        await expect(items).toHaveCount(5);
        await page.getByRole('button', { name: 'シリーズの第2巻以降を折りたたむ' }).first().click();
        await expect(items).toHaveCount(3);
        // 検索 (「テスト漫画」) と一緒: シリーズ3冊 → 1冊
        await page.locator('#toggle-search').click();
        const search = page.locator('#search-input');
        await search.fill('テスト漫画');
        await expect(items).toHaveCount(1);
        await search.fill('');
        await expect(items).toHaveCount(3);
        // 並べ替えを変えても数は同じ
        await page.getByRole('button', { name: '表示', exact: true }).click();
        const sort = page.locator('#sort-order');
        const opts = await sort.locator('option').evaluateAll((os) => os.map((o) => o.value));
        await sort.selectOption(opts[opts.length - 1]);
        await expect(items).toHaveCount(3);
        await page.keyboard.press('Escape');
        await page.getByRole('button', { name: 'シリーズの第2巻以降を折りたたむ' }).first().click();
        await expect(items).toHaveCount(5);
    });

    test('memo-templates（#818 で長文メモの既定のテンプレートに作り直した）: 長文メモの無い本で開くと見出し3つが入り、本の詳細にテンプレのボタンは無い', async ({ page }) => {
        await boot(page);
        await openDetail(page, 'B0PS000004');
        await expect(page.locator('#book-detail-pane button', { hasText: '+ 感想' })).toHaveCount(0);
        await page.locator('#book-detail-pane .memo-file-btn').click();
        await expect(page.locator('#book-memo-modal')).toHaveClass(/show/);
        await waitForBookMemoEditor(page);
        expect((await getBookMemoValue(page)).trim()).toBe('## 要点\n\n## 感想\n\n## 引用');
        // #819 (0.4.0): テンプレートを選んで入れる入口が長文メモのヘッダーに出る
        await expect(page.locator('#book-memo-tpl-btn')).toBeVisible();
    });

    test('reading-goal（標準外・保存先に実ファイルを置く）: 読み込まれ、設定で目標を入れて保存すると進捗が出る', async ({ page }) => {
        await boot(page, { plugins: { 'reading-goal': samplePlugin('reading-goal') } });
        // 設定→プラグイン→reading-goal の設定 (settings.js の口・standard-ops 等と同じ)
        await openPluginSettingsByClick(page, 'reading-goal');
        const goal = page.locator('#plugin-settings-modal .rg-set-goal');
        await goal.fill('12');
        await page.locator('.rg-set-save').click();
        await expect(page.locator('.rg-set-status')).not.toHaveText('');
        await page.keyboard.press('Escape');
        // ホームのウィジェットの追加から置ける＝追加の一覧に出て、置くと進捗 (n / 12 冊) が出る
        await page.evaluate(() => { location.hash = '#'; });
        await page.evaluate(() => window.bookshelf.dashboard._openWidgetPicker());
        await page.locator('#widget-picker-overlay .widget-picker-item', { hasText: '年間読書目標' }).first().click();
        await expect(page.locator('.rg-head').first()).toContainText('/ 12 冊');
    });
});
