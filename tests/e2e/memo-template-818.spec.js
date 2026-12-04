// イシュー#818: memo-templates を「長文メモの既定のテンプレート」に作り直した (registerBookMemoTemplate・属性プロバイダ)。
// 起動の読込から通す (保存先＝ハブの模擬・helpers/plugin-store.js)。長文メモは本の詳細の .memo-file-btn を押して開く
// (ハブではアプリ内エディタに固定)。本文の値の読み書きだけ helpers/book-memo.js (エディタの値・決定性のため)。
// 判定の中身 (辞書順・例外・frontmatter を捨てる) は tests/unit/plugin-book-memo-template-818.test.js。
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { test, expect } from './helpers/test-base.js';
import { openSettingsByClick } from './helpers/settings.js';
import { bootWithPluginStore, loadedPluginIds, PLUGIN_STORE_BOOKS } from './helpers/plugin-store.js';
import { waitForBookMemoEditor, getBookMemoValue, setBookMemoValue } from './helpers/book-memo.js';

const here = dirname(fileURLToPath(import.meta.url));
const STANDARD_IDS = ['author-grouping', 'dark-theme', 'highlights-builtin', 'memo-templates', 'series-grouping'];
const TEMPLATE = '## 要点\n\n## 感想\n\n## 引用\n';
const NEW_PATH = 'private/books/B0PS000004__別の本.md';
const OLD_PATH = 'private/books/B0PS000001__テスト漫画_1.md'; // 題名の空白は _ になる (storage.sanitizeFileName)

/** origin/main (#818 の前) で配っていた v0.2.0 の写し (短文メモ欄へ入れるボタン5個) */
const v020 = () => {
    const f = (n) => readFileSync(join(here, '../fixtures/plugins/memo-templates-0.2.0', n), 'utf8');
    return { 'manifest.json': f('manifest.json'), 'index.js': f('index.js') };
};

async function boot(page, opts = {}, want = STANDARD_IDS) {
    const mock = await bootWithPluginStore(page, opts);
    await expect.poll(() => loadedPluginIds(page), { timeout: 30_000 }).toEqual([...want].sort());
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

/** 本の詳細の「長文メモを書く/開く」を押して、エディタの本文を返す */
async function openMemoFromDetail(page, asin) {
    await openDetail(page, asin);
    await page.locator('#book-detail-pane .memo-file-btn').click();
    await expect(page.locator('#book-memo-modal')).toHaveClass(/show/);
    await waitForBookMemoEditor(page);
    return getBookMemoValue(page);
}

async function closeMemo(page) {
    await page.locator('#book-memo-fs-done').click();
    await expect(page.locator('#book-memo-modal')).not.toHaveClass(/show/);
}

test.describe('長文メモの既定のテンプレート (memo-templates・イシュー#818。0.4.0 で複数にした分は memo-template-819.spec.js)', () => {
    test('1・4: 長文メモの無い本で開くと見出し3つが入り、1行足して完了すると frontmatter・見出し・足した行が届く。詳細にテンプレのボタンは無い', async ({ page }) => {
        const { store } = await boot(page);
        const value = await openMemoFromDetail(page, 'B0PS000004');
        expect(value.trim()).toBe(TEMPLATE.trim());
        expect(value).not.toContain('# 別の本');

        await setBookMemoValue(page, `${value}読んだ感想の1行\n`);
        await closeMemo(page);
        await expect.poll(() => store.get(NEW_PATH) || '', { timeout: 15_000 }).toContain('読んだ感想の1行');
        const saved = store.get(NEW_PATH);
        expect(saved).toMatch(/^---\nasin: B0PS000004\ntitle: "別の本"\n/);
        expect(saved).toContain('## 要点\n\n## 感想\n\n## 引用\n');
        expect(saved.match(/^---$/gm).length).toBe(2);

        // 4: 本の詳細に、短文メモ欄へ入れるテンプレのボタン (旧 v0.2.0) が無い
        await openDetail(page, 'B0PS000004');
        await expect(page.locator('#book-detail-pane .mt-btn')).toHaveCount(0);
        await expect(page.locator('#book-detail-pane button', { hasText: '+ 感想' })).toHaveCount(0);
    });

    test('2a: 無効 (disabledPlugins) で起動すると、コアの雛形 (# 題名) になる', async ({ page }) => {
        await boot(page, { files: { 'private/settings.json': JSON.stringify({ disabledPlugins: ['memo-templates'] }) } },
            STANDARD_IDS.filter((id) => id !== 'memo-templates'));
        const value = await openMemoFromDetail(page, 'B0PS000004');
        expect(value.trim()).toBe('# 別の本');
    });

    test('2b: 設定の一覧で有効から無効へ切り替えると、コアの雛形に戻る (unregister の経路)', async ({ page }) => {
        await boot(page);
        await openSettingsByClick(page, 'plugins-section');
        const card = page.locator('#plugin-list-section .plugin-card-v2[data-plugin-id="memo-templates"]');
        await expect(card.locator('.plugin-toggle-input')).toBeChecked();
        await card.locator('.toggle-switch').click();
        await expect(card.locator('.plugin-toggle-input')).not.toBeChecked();
        await expect.poll(() => loadedPluginIds(page)).not.toContain('memo-templates');
        await page.keyboard.press('Escape');
        const value = await openMemoFromDetail(page, 'B0PS000004');
        expect(value.trim()).toBe('# 別の本');
    });

    test('3: 既存の長文メモがある本は自分の文のまま開き、キャンセルで閉じればその path へ書かない・完了でもテンプレートは混ざらない', async ({ page }) => {
        const mine = '---\nasin: B0PS000001\ntitle: "テスト漫画 1"\n---\n\n自分で書いた長文メモ\n';
        const { store, writes } = await boot(page, {
            files: { [OLD_PATH]: mine, 'private/notes.json': JSON.stringify({ notes: { B0PS000001: { memo: '', rating: 0, hasDetailMemo: true } } }) }
        });
        const value = await openMemoFromDetail(page, 'B0PS000001');
        expect(value.trim()).toBe('自分で書いた長文メモ');
        expect(value).not.toContain('## 要点');
        // キャンセルで閉じると、その path へは1回も書かない
        await page.locator('#book-memo-fs-cancel').click();
        await expect(page.locator('#book-memo-modal')).not.toHaveClass(/show/);
        await page.waitForTimeout(500);
        expect(writes.filter((w) => w.path === OLD_PATH)).toEqual([]);
        expect(store.get(OLD_PATH)).toBe(mine);
        // 「完了」はコアの今の動きで書き直す (updated の時刻だけ変わる) が、本文にテンプレートは混ざらない
        await openMemoFromDetail(page, 'B0PS000001');
        await closeMemo(page);
        await expect.poll(() => writes.filter((w) => w.path === OLD_PATH).length, { timeout: 15_000 }).toBe(1);
        expect(store.get(OLD_PATH)).toContain('\n自分で書いた長文メモ\n');
        expect(store.get(OLD_PATH)).not.toContain('## 要点');
    });

    test('5: 保存先の v0.2.0 (.seed 無し) は「更新あり」→更新する→確かめ OK で、再読込なしにボタンが消えテンプレートが入る', async ({ page }) => {
        await boot(page, { plugins: { 'memo-templates': v020() } });
        await expect.poll(() => page.evaluate(() => Array.isArray(window.bookshelf?.pluginLoader?.standardUpdates)), { timeout: 20_000 }).toBe(true);
        // 今は v0.2.0 が動いている (短文メモ欄へのボタンが出る)
        await openDetail(page, 'B0PS000004');
        await expect(page.locator('#book-detail-pane button', { hasText: '+ 感想' }).first()).toBeVisible();

        await openSettingsByClick(page, 'plugins-section');
        const card = page.locator('#plugin-list-section .plugin-card-v2[data-plugin-id="memo-templates"]');
        await expect(card.locator('.plugin-update-badge')).toHaveText('更新あり');
        await card.locator('.plugin-card-update').click();
        const cfm = page.locator('.cfm-overlay');
        await expect(cfm).toBeVisible();
        await cfm.locator('.cfm-ok').click();
        await expect(page.locator('.toast', { hasText: 'を更新しました' })).toBeVisible();
        await expect(card.locator('.plugin-update-badge')).toHaveCount(0);
        await page.keyboard.press('Escape');

        await openDetail(page, 'B0PS000004');
        await expect(page.locator('#book-detail-pane button', { hasText: '+ 感想' })).toHaveCount(0);
        await expect(page.locator('#book-detail-pane .mt-btn')).toHaveCount(0);
        const value = await openMemoFromDetail(page, 'B0PS000004');
        expect(value.trim()).toBe(TEMPLATE.trim());
    });

    test('6: ハイライトのデータの無い本では、ハイライトの節が出ない (読み込み中の表示も残らない)', async ({ page }) => {
        await boot(page);
        await openDetail(page, 'B0PS000004');
        // 他の節 (author-grouping 等) が描かれた後で見る
        await page.waitForTimeout(300);
        await expect(page.locator('#book-detail-pane .plugin-detail-section[data-plugin-section="highlights"]')).toBeHidden();
        await expect(page.locator('#book-detail-pane')).not.toContainText('この本のハイライトはありません');
        await expect(page.locator('#book-detail-pane')).not.toContainText('読み込み中…');
    });
});
