// プラグイン開発者向けガイド (docs/plugin-dev.md) の見本が、今のアプリで本当に動くかを確かめる。
// 見本は本文へ直書きする決まり＝本文から印つきのコードを抜いて (helpers/plugin-dev-doc.js) 保存先 (模擬ハブ) に置き、
// 起動の読込から activate させ、利用者に見える結果を画面の操作で見る。本文を直して見本が壊れたらここが赤になる。
// 名前・リンク・内部の語の突き合わせは tests/unit/plugin-dev-docs.test.js。
import { test, expect } from './helpers/test-base.js';
import { bootWithPluginStore, loadedPluginIds } from './helpers/plugin-store.js';
import { openCommandPalette } from './helpers/nav.js';
import { openSettingsByClick, openPluginAdd } from './helpers/settings.js';
import { waitForHubStartupForTest } from './helpers/gate-hub.js';
import { waitForBookMemoEditor, getBookMemoValue } from './helpers/book-memo.js';
import { docExamplePlugins, docWidgetPlugin, readDoc } from './helpers/plugin-dev-doc.js';

const EXAMPLES = docExamplePlugins();
const plugins = Object.fromEntries(EXAMPLES.map((p) => [p.id, p.plugin]));
plugins['doc-widget'] = docWidgetPlugin();

/** ⌘K で q を打ち、先頭のコマンドの字を返して Enter で実行する */
async function runCommand(page, q, title) {
    await openCommandPalette(page);
    await page.locator('#cmdk-input').fill(q);
    await expect(page.locator('#cmdk-results')).toContainText(title);
    await page.keyboard.press('Enter');
    await expect(page.locator('#cmdk-input')).toBeHidden(); // パレットが閉じてから run が呼ばれる＝次の Esc を見本の画面へ届ける
}

/** 次に出る alert の字を受けて閉じる */
const nextDialog = (page) => new Promise((resolve) => page.once('dialog', async (d) => { const m = d.message(); await d.accept(); resolve(m); }));

const card = (page, id) => page.locator(`#plugin-list-section .plugin-row[data-plugin-id="${id}"]`);
const helloButton = (page) => page.locator('#header-controls [title="蔵書の数を見る"]');

test.describe('プラグイン開発者向けガイドの見本', () => {
    test('印つきの見本が全部読み込まれ、コマンド・ボタン・節・データファイル・テンプレート・設定・ウィジェットが画面で動き、無効にすると消える', async ({ page }) => {
        expect(EXAMPLES.map((p) => p.id)).toEqual(expect.arrayContaining(['my-first-plugin', 'hello-bookshelf', 'same-author', 'open-count', 'draft-save', 'memo-template', 'unrated-shelf']));
        await page.setViewportSize({ width: 1280, height: 900 });
        const errors = [];
        page.on('pageerror', (e) => errors.push(e.message));
        const { store } = await bootWithPluginStore(page, { plugins });
        await waitForHubStartupForTest(page);
        for (const id of Object.keys(plugins)) await expect.poll(() => loadedPluginIds(page), { timeout: 20_000 }).toContain(id);

        await test.step('2章 最小の1本: ⌘K のコマンドで冊数が出る', async () => {
            const d = nextDialog(page);
            await runCommand(page, 'My First', 'My First: 蔵書の冊数を出す');
            expect(await d).toBe('蔵書 5 冊 / 本棚 1 個');
        });

        await test.step('4章 一通り: コマンドとボタンから同じ画面が開き、CSS が当たり、Esc で閉じる', async () => {
            await runCommand(page, 'Hello', 'Hello: 蔵書の数を見る');
            await expect(page.locator('.hello-card')).toContainText('蔵書 5 冊 / 本棚 1 個');
            await expect(page.locator('.hello-card')).toHaveCSS('padding-top', '8px');
            await page.keyboard.press('Escape');
            await expect(page.locator('.hello-card')).toHaveCount(0);
            await helloButton(page).click();
            await expect(page.locator('.hello-card')).toBeVisible();
            await page.keyboard.press('Escape');
            await expect(page.locator('.hello-card')).toHaveCount(0);
        });

        await test.step('5章 データファイル: コマンドで counts.json を書く', async () => {
            const d = nextDialog(page);
            await runCommand(page, '押した回数', '押した回数を数える');
            expect(await d).toBe('1 回目です');
            await expect.poll(() => store.get('plugins/open-count/data/counts.json') || '').toContain('"opened":1'); // writePluginFile は渡した字のまま
        });

        await test.step('5章 まとめて保存: 1秒の間に2回押すと、保存は1回で count.json に 2 が載り、送れたら端末の控えが消える', async () => {
            await runCommand(page, 'まとめて保存', '押した数をあとでまとめて保存する');
            await runCommand(page, 'まとめて保存', '押した数をあとでまとめて保存する');
            await expect.poll(() => store.get('plugins/draft-save/data/count.json') || '').toBe('{"count":2}');
            await expect.poll(() => page.evaluate(() => localStorage.getItem('draft-save:count'))).toBeNull();
        });

        await test.step('5章 本の詳細の節: 同じ著者の本だけを数え、他に無い本では節を出さない', async () => {
            await page.evaluate(() => { location.hash = '#book/B0PS000001'; });
            await expect(page.locator('#book-detail-pane')).toContainText('この著者の他の蔵書: 2 冊（テスト漫画 2 / テスト漫画 3）');
            await page.evaluate(() => { location.hash = '#book/B0PS000005'; });
            await expect(page.locator('#book-detail-pane')).toContainText('ひとりの本');
            await expect(page.locator('#book-detail-pane')).not.toContainText('この著者の他の蔵書: ');
        });

        await test.step('5章 長文メモのテンプレート: 新しいメモに既定の1つが入り、一覧に2つ出る', async () => {
            await page.evaluate(() => { location.hash = '#book/B0PS000004'; });
            await expect(page.locator('#book-detail-pane')).toContainText('別の本');
            await page.locator('#book-detail-pane .memo-file-btn').click();
            await expect(page.locator('#book-memo-modal')).toHaveClass(/show/);
            await waitForBookMemoEditor(page);
            // 辞書順で memo-template が標準の memo-templates より先＝見本の既定の1つが入る
            expect(await getBookMemoValue(page)).toContain('## 別の本 を読んだきっかけ');
            await page.locator('#book-memo-more-btn').click();
            await page.locator('#book-memo-tpl-item').click();
            const sheet = page.locator('#book-memo-tpl-modal');
            await expect(sheet).toHaveClass(/show/);
            const names = sheet.locator('.book-memo-tpl-row .book-memo-tpl-name');
            await expect(names.filter({ hasText: '読書ログ' })).toHaveCount(1);
            await expect(names.filter({ hasText: '引用だけ' })).toHaveCount(1);
            await page.keyboard.press('Escape');
            await expect(sheet).not.toHaveClass(/show/);
            await page.locator('#book-memo-fs-back').click();
            await expect(page.locator('#book-memo-modal')).not.toHaveClass(/show/);
        });

        await test.step('5章 設定: 設定 → プラグイン → same-author の行から保存すると設定に載る', async () => {
            await openSettingsByClick(page, 'plugins-section');
            await card(page, 'same-author').locator('.plugin-row-open').click();
            await page.locator('#plugin-page-body input.limit').fill('3');
            await page.locator('#plugin-page-body button.save').click();
            await expect.poll(() => JSON.parse(store.get('private/settings.json') || '{}').pluginConfig?.['same-author']).toEqual({ limit: 3 });
            await page.locator('#plugins-page-back').click();
            await expect(page.locator('#plugin-page-body')).toBeHidden();
        });

        await test.step('5章 ウィジェット: ホームの「レイアウト編集」から足すと描かれる', async () => {
            await page.keyboard.press('Escape');
            await page.evaluate(() => { location.hash = '#'; });
            // 前の形(編集モード)を見る＝切り替えを0にして描き直してから入る
            await page.evaluate(() => { localStorage.setItem('bookshelf.flag.homeLayoutOps', '0'); window.bookshelf.dashboard.render(); });
            await page.locator('#dashboard-edit-toggle').click();
            await page.locator('#add-widget-card').click();
            await page.locator('#widget-picker-overlay .widget-picker-item', { hasText: '未評価の本' }).first().click();
            await page.locator('#dashboard-edit-done').click();
            await expect(page.locator('[data-widget-id]', { hasText: '5 冊が未評価です' })).toHaveCount(1);
        });

        await test.step('5章 自動の本棚: 左ナビの「すべての本」の下に出て、開くと条件の本だけが並ぶ', async () => {
            const row = page.locator('#sidebar-bookshelf-tree .tree-node[data-bookshelf-id="~unrated"]');
            await expect(row).toHaveCount(1);
            await expect(row).toContainText('まだ★を付けていない本');
            await expect(row.locator('.bsr-count')).toHaveText('5');
            await row.click();
            await expect(page).toHaveURL(/#\/bookshelf\/~unrated$/);
            await expect(page.locator('#current-bookshelf-desc')).toHaveText('★を付けていない本が自動で入ります');
            await expect(page.locator('#bookshelf .book-item[data-asin]')).toHaveCount(5);
        });

        await test.step('無効にすると: hello のコマンド・ボタン・CSS が消える', async () => {
            await openSettingsByClick(page, 'plugins-section');
            await expect(card(page, 'hello-bookshelf').locator('[data-toggle-plugin]')).toBeChecked();
            await card(page, 'hello-bookshelf').locator('.toggle-switch').click();
            await expect(card(page, 'hello-bookshelf').locator('[data-toggle-plugin]')).not.toBeChecked();
            await expect.poll(() => loadedPluginIds(page)).not.toContain('hello-bookshelf');
            await page.keyboard.press('Escape');
            await expect(helloButton(page)).toHaveCount(0);
            await expect.poll(() => page.evaluate(() => [...document.querySelectorAll('style')].some((s) => s.textContent.includes('.hello-card')))).toBe(false);
            await openCommandPalette(page);
            await page.locator('#cmdk-input').fill('Hello');
            await expect(page.locator('#cmdk-results')).not.toContainText('Hello: 蔵書の数を見る');
        });

        expect(errors).toEqual([]);
    });

    test('3章 リポジトリURLからインストール: ガイドの例の URL を貼ると確かめの画面が出て、入ってその場で動く', async ({ page }) => {
        // ガイドの例: 2章のプラグインを https://github.com/<you>/my-plugins の my-first-plugin/ に置いた時の URL
        const url = readDoc().match(/https:\/\/github\.com\/<you>\/my-plugins\/tree\/main\/my-first-plugin/)?.[0];
        expect(url).toBeTruthy();
        const pasted = url.replace('<you>', 'someone');
        const mine = plugins['my-first-plugin'];
        const requested = [];
        await page.route('https://raw.githubusercontent.com/**', async (route) => {
            const u = route.request().url(); requested.push(u);
            const m = u.match(/^https:\/\/raw\.githubusercontent\.com\/someone\/my-plugins\/main\/my-first-plugin\/(manifest\.json|index\.js)$/);
            return m ? route.fulfill({ status: 200, contentType: 'text/plain', body: mine[m[1]] }) : route.fulfill({ status: 404, body: '' });
        });
        await page.setViewportSize({ width: 1280, height: 900 });
        const { store } = await bootWithPluginStore(page, { plugins: {} });
        await waitForHubStartupForTest(page);
        expect(await loadedPluginIds(page)).not.toContain('my-first-plugin');

        await openSettingsByClick(page, 'plugins-section');
        await openPluginAdd(page);
        await page.locator('#plugin-repo-url').fill(pasted);
        await page.locator('#install-plugin-btn').click();
        const cfm = page.locator('.cfm-overlay');
        await expect(cfm).toContainText('my-first-plugin');
        await expect(cfm).toContainText('0.1.0');
        await cfm.locator('.cfm-ok').click();
        await expect(page.locator('.toast', { hasText: 'My First Plugin' })).toBeVisible();
        await expect.poll(() => loadedPluginIds(page)).toContain('my-first-plugin');
        await expect.poll(() => [...store.keys()].filter((k) => k.startsWith('plugins/my-first-plugin/')).sort()).toEqual(['plugins/my-first-plugin/index.js', 'plugins/my-first-plugin/manifest.json']);
        expect(requested.every((u) => u.includes('/someone/my-plugins/main/my-first-plugin/'))).toBe(true);

        await page.keyboard.press('Escape');
        const d = nextDialog(page);
        await runCommand(page, 'My First', 'My First: 蔵書の冊数を出す');
        expect(await d).toBe('蔵書 5 冊 / 本棚 1 個');
    });
});
