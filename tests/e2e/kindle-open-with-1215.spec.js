// 「Kindleで読む」の開き方を変えると、開いたままの本の詳細のリンクがすぐ替わり、編集中に打った字は残る (イシュー#1215)
import { test, expect } from './helpers/test-base.js';
import { openSettingsByClick } from './helpers/settings.js';
import { readFileSync } from 'node:fs';

const USERDATA = readFileSync(new URL('../fixtures/fixture-userdata.json', import.meta.url), 'utf-8');
const LIBRARY = readFileSync(new URL('../fixtures/fixture-library.json', import.meta.url), 'utf-8');

for (const [width, height] of [[390, 844], [1280, 800]]) {
    test(`幅${width}: 開き方を変えると、開いている詳細のリンクだけが替わる`, async ({ page }) => {
        await page.setViewportSize({ width, height });
        await page.addInitScript(([u, l]) => {
            localStorage.setItem('virtualBookshelf_userData', u);
            localStorage.setItem('virtualBookshelf_library', l);
            localStorage.setItem('bookshelf_sync', JSON.stringify({ method: 'local' }));
        }, [USERDATA, LIBRARY]);
        await page.goto('index.html');
        await page.waitForFunction(() => window.bookshelf && window.bookshelf.userData && (window.bookshelf.books || []).length > 0);
        await page.evaluate(() => window.bookshelf.switchBookshelf('all'));
        await page.locator('#bookshelf .book-item').first().click();
        await page.locator('#app-detail .edit-mode-btn').click();
        const link = page.locator('#book-detail-pane .kindle-link');
        await expect(link).toHaveAttribute('target', '_blank');
        const web = await link.getAttribute('href');
        await page.locator('#book-detail-pane input.edit-original-asin').fill('B0NEW00001');
        // 本の詳細を開いたまま、設定の「Kindle・読書ノート」へ移って選び、「戻る」で詳細へ戻る
        const pick = async (value) => {
            await openSettingsByClick(page, 'longmemo-section');
            await page.locator('#setting-kindle-open-with').selectOption(value);
            await page.goBack(); // 節 → 一覧
            await expect(page.locator('#setting-kindle-open-with')).toBeHidden();
            await page.goBack(); // 一覧 → 本の詳細
            await expect(page.locator('#settings-modal')).not.toHaveClass(/show/);
        };
        await pick('app');
        await expect(link).not.toHaveAttribute('target', /./);
        await expect(link).toHaveAttribute('title', /Kindle アプリで開きます/);
        expect(await link.getAttribute('href')).not.toBe(web);
        await expect(page.locator('#book-detail-pane input.edit-original-asin')).toHaveValue('B0NEW00001');
        await pick('web');
        await expect(link).toHaveAttribute('href', web);
        await expect(link).toHaveAttribute('target', '_blank');
    });
}
