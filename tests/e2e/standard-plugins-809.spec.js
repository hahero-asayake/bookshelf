// 標準機能 (js/plugin-loader.js:20) と reading-goal の本物 (plugins-sample/<id>/index.js) を、
// 「起動→種→同じ起動で読込」の経路から通して、1個につき主な動きを1つずつ見る (イシュー#809 step1)。
// 保存先はハブの私的データ API の模擬 (helpers/plugin-store.js)。関数の直呼びで activate しない。
import { test, expect } from './helpers/test-base.js';
import { bootWithPluginStore, loadedPluginIds, PLUGIN_STORE_BOOKS } from './helpers/plugin-store.js';
import { waitForBookMemoEditor, getBookMemoValue } from './helpers/book-memo.js';
import { SORTED_STANDARD_IDS as STANDARD_IDS } from './helpers/standard-plugins.js';
import { enterArtEdit, openArtPublishFace } from './helpers/art-editor.js';


async function boot(page, opts = {}) {
    const mock = await bootWithPluginStore(page, opts);
    const want = [...new Set([...STANDARD_IDS, ...Object.keys(opts.plugins || {})])].sort();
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

    test('author-grouping: 13冊目からは［ほか N冊を表示］を押すとその場に全部出て、［一部だけ表示］で戻る (イシュー#1215)', async ({ page }) => {
        const more = Array.from({ length: 12 }, (_, i) => ({ ...PLUGIN_STORE_BOOKS[0], asin: `B0PSX000${String(i).padStart(2, '0')}`, title: `続きの本 ${i}` }));
        await boot(page, { books: [...PLUGIN_STORE_BOOKS, ...more] });
        await openDetail(page, 'B0PS000001');
        const sec = page.locator('#book-detail-pane .plugin-detail-section', { hasText: 'この著者の他の蔵書' });
        await expect(sec).toContainText('この著者の他の蔵書 (14)');
        const items = sec.locator('.ag-item:visible');
        await expect(items).toHaveCount(12);
        const button = sec.locator('.ag-more');
        await expect(button).toHaveText('ほか 2冊を表示');
        expect((await button.boundingBox()).height).toBe(36);
        await button.click();
        await expect(items).toHaveCount(14);
        await expect(button).toHaveText('一部だけ表示');
        await button.click();
        await expect(items).toHaveCount(12);
        await button.click();
        await items.last().click(); // 後から出した本も、押すとその本の詳細へ移る
        await expect(page).not.toHaveURL(/#book\/B0PS000001/);
        await expect(page).toHaveURL(/#book\//);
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
        await page.getByRole('button', { name: '記事エディタ', exact: true }).first().click();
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
        await enterArtEdit(page);
        // #1065: タグの行は「仕上げとpush」の面に在る。その面の文字も測る
        await openArtPublishFace(page);
        await page.waitForTimeout(200);
        expect(await measure('#art-publish-modal', '仕上げと送信'), '仕上げと送信で測った数').toBeGreaterThan(0);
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

    // イシュー#934: 0.3.0 はアプリが取り込んだ private/highlights.json (api.getHighlights) だけで描く
    const hlFile = (books, importedAt = '2026-12-15T12:00:00.000Z') => JSON.stringify({
        version: 1, source: 'kindle-notebook', importedAt,
        stats: { books: Object.keys(books).length, items: Object.values(books).reduce((a, b) => a + b.items.length, 0), limitedBooks: Object.values(books).filter((b) => b.limited).length },
        books
    });

    test('highlights-builtin: private/highlights.json の本の詳細にハイライト・取込日時・メモ・位置が出て「他 N 件を表示」が開く。上限の本に注記。data の無い本では節が出ない (#818・#934)', async ({ page }) => {
        const items = Array.from({ length: 8 }, (_, i) => ({ text: `ハイライトの文の見本その${i + 1}です。`, location: String(100 + i), ...(i === 0 ? { note: '見本のメモ', page: '12' } : {}) }));
        await boot(page, {
            files: {
                'private/highlights.json': hlFile({
                    B0PS000001: { title: 't1', author: 'a', items },
                    B0PS000002: { title: 't2', author: 'a', items: [{ text: '上限の本の一文' }], declared: { highlights: 10, notes: 0 }, limited: true }
                })
            }
        });
        await openDetail(page, 'B0PS000001');
        const sec = page.locator('#book-detail-pane .plugin-detail-section', { hasText: 'ハイライト' });
        await expect(sec).toContainText('ハイライト (8)');
        await expect(sec.locator('.hl-imported')).toContainText('時点の取り込み');
        await expect(sec).toContainText('メモ: 見本のメモ');
        await expect(sec).toContainText('位置: 100・ページ: 12');
        await expect(sec.locator('.hl-limited')).toHaveCount(0);
        const toggle = sec.locator('.hl-toggle');
        await expect(toggle).toBeVisible();
        await toggle.click();
        await expect(sec.locator('.hl-rest')).toBeVisible();
        await expect(sec).toContainText('その8');
        await openDetail(page, 'B0PS000002');
        const sec2 = page.locator('#book-detail-pane .plugin-detail-section', { hasText: 'ハイライト (1)' });
        await expect(sec2.locator('.hl-limited')).toContainText('Amazon の表示は 10 件');
        await openDetail(page, 'B0PS000004');
        await expect(page.locator('#book-detail-pane .plugin-detail-section', { hasText: 'ハイライト (' })).toHaveCount(0);
        // data の無い本では節を出さない (空の host は .plugin-detail-section:empty で枠ごと消える・#818 で直した)
        await expect(page.locator('#book-detail-pane .plugin-detail-section[data-plugin-section="highlights"]')).toBeHidden();
        await expect(page.locator('#book-detail-pane')).not.toContainText('この本のハイライトはありません');
    });

    test('highlights-builtin: 旧形式 (data/index.json) だけが在る本には「取り込み直すと出ます」の1行だけを出す。旧形式は読まない (#934)', async ({ page }) => {
        await boot(page, {
            files: {
                'plugins/highlights-builtin/data/index.json': JSON.stringify({ B0PS000001: 'test1.md' }),
                'plugins/highlights-builtin/data/HighlightsASCII/test1.md': '# t\n\n## Highlights\n旧形式の本文はもう出ない。十分な長さ。 — location: [100]\n'
            }
        });
        await openDetail(page, 'B0PS000001');
        const sec = page.locator('#book-detail-pane .plugin-detail-section[data-plugin-section="highlights"]');
        await expect(sec).toContainText('取り込み直すと出ます');
        await expect(sec).not.toContainText('旧形式の本文');
        await openDetail(page, 'B0PS000004');
        await expect(page.locator('#book-detail-pane .plugin-detail-section[data-plugin-section="highlights"]')).toBeHidden();
    });

    test('highlights-builtin: 取り込み (約3MB・1万件) を保存先へ書くと、開いている本の詳細が再読み込みなしで描き直り、読み直しても同じ物が出る (#934)', async ({ page }) => {
        const mock = await boot(page, {
            files: { 'private/highlights.json': hlFile({ B0PS000003: { title: 't3', author: 'a', items: [{ text: '前回の一文' }] } }, '2026-12-01T00:00:00.000Z') }
        });
        await openDetail(page, 'B0PS000003');
        const sec = page.locator('#book-detail-pane .plugin-detail-section[data-plugin-section="highlights"]');
        await expect(sec).toContainText('ハイライト (1)');
        const loadsBefore = await page.evaluate(() => performance.getEntriesByType('navigation').length);
        // 取り込みの画面は step4 で足す。ここでは保存の口 (syncBatch→ハブの /data/batch) を通す
        const r = await page.evaluate(async () => {
            const t = 'あ漢字カナabc、。'.repeat(10);
            const books = { B0PS000003: { title: 't3', author: 'a', items: Array.from({ length: 12 }, (_, i) => ({ text: `新しい一文${i + 1}`, location: String(i) })) } };
            for (let b = 0; b < 300; b++) {
                books['B0X' + String(b).padStart(7, '0')] = { title: '本の題', author: '著者', items: Array.from({ length: 33 }, (_, i) => ({ text: t, location: String(i), color: 'yellow' })) };
            }
            return window.bookshelf.highlights.replaceAll({ books });
        });
        expect(r.stats.items).toBe(12 + 300 * 33);
        await expect(sec).toContainText('ハイライト (12)');
        await expect(sec).not.toContainText('前回の一文');
        expect(await page.evaluate(() => performance.getEntriesByType('navigation').length)).toBe(loadsBefore);
        const saved = mock.store.get('private/highlights.json');
        expect(saved.length).toBeGreaterThan(1_500_000); // UTF-16 の字数＝約3MB (UTF-8)
        expect(JSON.parse(saved).stats.items).toBe(12 + 300 * 33);
        // 控えを捨てて保存先から読み直しても同じ物が出る (3MB をハブの模擬から読む)
        await page.evaluate(() => window.bookshelf.highlights.invalidate());
        await expect(sec).toContainText('ハイライト (12)');
        expect(await page.evaluate(async () => (await window.bookshelf.highlights.info()).stats.items)).toBe(12 + 300 * 33);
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
        await page.getByRole('button', { name: 'シリーズまとめ', exact: true }).first().click();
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
        await page.getByRole('button', { name: 'シリーズまとめ', exact: true }).first().click();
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
        // #819 (0.4.0): テンプレートを選んで入れる入口が「…」の中に出る
        await page.locator('#book-memo-more-btn').click();
        await expect(page.locator('#book-memo-tpl-item')).toBeVisible();
    });

    test('widget-pack の年間読書目標（単体の reading-goal の後継・#853）: 置いたウィジェットの「目標を決める」で目標を入れると進捗が出る (#911)', async ({ page }) => {
        await boot(page);
        // ホームのウィジェットの追加から置ける＝追加の一覧に出て、置くと「目標を決める」が出る
        await page.evaluate(() => { location.hash = '#'; });
        await page.evaluate(() => window.bookshelf.dashboard._openWidgetPicker());
        await page.locator('#widget-picker-overlay .widget-picker-item', { hasText: '年間読書目標' }).first().click();
        // イシュー#911: 目標は置いたウィジェットごとの設定 (プラグインの設定のページには出さない)
        await page.locator('.dashboard-widget').getByRole('button', { name: '目標を決める' }).first().click();
        const dlg = page.getByRole('dialog', { name: '年間読書目標の設定' });
        await dlg.getByLabel('目標の冊数').fill('12');
        await dlg.getByLabel('目標の冊数').press('Tab');
        await page.keyboard.press('Escape');
        await expect(page.locator('.dashboard-widget .wp-unit', { hasText: '/ 12冊' }).first()).toBeVisible();
    });
});
