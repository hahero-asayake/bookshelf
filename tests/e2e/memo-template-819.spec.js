// イシュー#819: 長文メモのテンプレートを複数作って名前を付け、書く時に選んで入れる (memo-templates 0.4.0 + コアの一覧の面)。
// 起動の読込から通す (保存先＝ハブの模擬・helpers/plugin-store.js)。長文メモは本の詳細の .memo-file-btn から開く。
// 入口＝読書ノートの「…」の #book-memo-tpl-item → 一覧のシート #book-memo-tpl-modal → 「テンプレートを管理」→ プラグインの設定。
// 本文の値の読み書きだけ helpers/book-memo.js (決定性のため)。判定の中身は tests/unit/memo-templates-plugin-819.test.js と
// tests/unit/plugin-book-memo-template-819.test.js。
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { test, expect, blockExternalForTest } from './helpers/test-base.js';
import { openSettingsByClick, pressOnPluginPage } from './helpers/settings.js';
import { bootWithPluginStore, loadedPluginIds, PLUGIN_STORE_BOOKS } from './helpers/plugin-store.js';
import { waitForBookMemoEditor, getBookMemoValue, setBookMemoValue, closeBookMemo } from './helpers/book-memo.js';
import { stubFolderPickerForTest, connectLocalFolderForTest, seedLocalLibraryOnceForTest } from './helpers/gate-local.js';
import { SORTED_STANDARD_IDS as STANDARD_IDS } from './helpers/standard-plugins.js';

const here = dirname(fileURLToPath(import.meta.url));
const BUILTIN = '## 要点\n\n## 感想\n\n## 引用';
const NEW_ASIN = 'B0PS000004'; // 題名「別の本」・長文メモ無し
const OLD_PATH = 'private/books/B0PS000001__テスト漫画_1.md';
const sha = (t) => 'sha256:' + createHash('sha256').update(t, 'utf8').digest('hex');

/** #818 で配っていた 0.3.0 の写し (.seed 在り・未編集＝ハヘロの保存先が #815 の後に持つ形) */
const v030 = () => {
    const f = (n) => readFileSync(join(here, '../fixtures/plugins/memo-templates-0.3.0', n), 'utf8');
    const m = f('manifest.json'); const i = f('index.js');
    return { 'manifest.json': m, 'index.js': i, '.seed': JSON.stringify({ version: '0.3.0', files: { 'manifest.json': sha(m), 'index.js': sha(i) } }, null, 2) };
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

async function openMemo(page, asin = NEW_ASIN) {
    await openDetail(page, asin);
    await page.locator('#book-detail-pane .memo-file-btn').click();
    await expect(page.locator('#book-memo-modal')).toHaveClass(/show/);
    await waitForBookMemoEditor(page);
    return getBookMemoValue(page);
}

/** 書いた分を残さずに閉じる: 変えた所が在れば「…」→［開いた時の中身に戻す］で戻してから「←」 (閉じると自動で保存されるため・イシュー#1173) */
async function closeMemo(page) {
    const revert = page.locator('#book-memo-revert');
    await page.locator('#book-memo-more-btn').click();
    await expect(revert).toBeVisible();
    if (await revert.getAttribute('aria-disabled') === 'true') {
        await page.keyboard.press('Escape');
        await expect(revert).toBeHidden();
    } else {
        await revert.click();
        await page.locator('.cfm-overlay .cfm-ok').click();
        await expect(page.locator('.cfm-overlay')).toHaveCount(0);
    }
    await closeBookMemo(page);
}

const sheet = (page) => page.locator('#book-memo-tpl-modal');
async function openSheet(page) {
    await page.locator('#book-memo-more-btn').click();
    await page.locator('#book-memo-tpl-item').click();
    await expect(sheet(page)).toHaveClass(/show/);
}
const sheetRows = (page) => sheet(page).locator('.book-memo-tpl-row');
const sheetLabels = (page) => sheetRows(page).locator('.book-memo-tpl-name').allTextContents();
const starredLabels = (page) => sheetRows(page).filter({ has: page.locator('.book-memo-tpl-def') }).locator('.book-memo-tpl-name').allTextContents();

/** シートの「テンプレートを管理」→ コアの管理の面 #book-memo-tpl-page (中身は memo-templates の registerSettings・#819 step6) */
const tplPage = (page) => page.locator('#book-memo-tpl-page');
async function openManage(page) {
    await openSheet(page);
    await sheet(page).locator('.book-memo-tpl-manage-btn').first().click();
    await expect(tplPage(page)).toHaveClass(/show/);
    await expect(page.locator('#book-memo-tpl-page-body .mt-root')).toBeVisible();
    return page.locator('#book-memo-tpl-page-body .mt-root');
}
async function closeManage(page) {
    await page.locator('#book-memo-tpl-page-back').click();
    await expect(tplPage(page)).not.toHaveClass(/show/);
}

/** 「既定にする」の切り替えを入れる (行の全体が押せる所) */
async function turnOnDefault(root) {
    await root.locator('.ui-row', { has: root.page().locator('.mt-default') }).click();
    await expect(root.locator('.mt-default')).toBeChecked();
}

/** 管理の画面で新しく作る */
async function createTemplate(page, root, { name, body, def = false }) {
    await root.locator('.mt-new').click();
    await root.locator('.mt-name').fill(name);
    await root.locator('.mt-body').fill(body);
    if (def) await turnOnDefault(root);
    await root.locator('.mt-save').click();
    await expect(root.locator('.mt-msg')).toHaveText('保存しました。');
}

const remoteConfig = (store) => {
    const s = store.get('private/settings.json');
    return s ? (JSON.parse(s).pluginConfig || {})['memo-templates'] : undefined;
};

test.describe('長文メモのテンプレートを選んで入れる (memo-templates 0.4.0・イシュー#819)', () => {
    test('1: 初めては要点・感想・引用が新しいメモに入り、シートに「読書メモ（記事向け）」の1行と★', async ({ page }) => {
        const { store } = await boot(page);
        const v = await openMemo(page);
        expect(v.trim()).toBe(BUILTIN);
        await openSheet(page);
        expect(await sheetLabels(page)).toEqual(['読書メモ（記事向け）']);
        expect(await starredLabels(page)).toEqual(['読書メモ（記事向け）']);
        // 起動・開いただけでは設定を書かない
        expect(remoteConfig(store)).toBeUndefined();
    });

    test('2・3・4: 管理で作ると保存先に届き、別の端末でもシートに2行出る。既定を変える・既定なしにする', async ({ page, browser }) => {
        const { store } = await boot(page);
        await openMemo(page);
        let root = await openManage(page);
        await createTemplate(page, root, { name: '短い感想', body: '## ひとこと\n' });
        // 2: 保存先の private/settings.json に届く
        await expect.poll(() => remoteConfig(store)?.templates?.length, { timeout: 15_000 }).toBe(2);
        const cfg = remoteConfig(store);
        expect(cfg.defaultId).toBe('reading-memo');
        expect(cfg.templates.map((t) => t.name)).toEqual(['読書メモ（記事向け）', '短い感想']);
        expect(cfg.templates[1].body).toBe('## ひとこと\n');
        await closeManage(page);
        await closeMemo(page);

        // 3: 別の端末 (別の context) で同じ保存先から起動すると、シートに2行
        const ctx2 = await browser.newContext();
        await blockExternalForTest(ctx2);
        const page2 = await ctx2.newPage();
        await boot(page2, { files: Object.fromEntries([...store].filter(([p]) => !p.startsWith('plugins/'))) });
        await openMemo(page2);
        await openSheet(page2);
        expect(await sheetLabels(page2)).toEqual(['読書メモ（記事向け）', '短い感想']);
        expect(await starredLabels(page2)).toEqual(['読書メモ（記事向け）']);
        await ctx2.close();

        // 4: 「短い感想」を既定にすると、新しい長文メモが「## ひとこと」
        await openMemo(page);
        root = await openManage(page);
        await root.locator('.mt-row', { hasText: '短い感想' }).click();
        await turnOnDefault(root);
        await root.locator('.mt-save').click();
        await expect(root.locator('.mt-msg')).toHaveText('保存しました。');
        // 既定の行は塗りつぶしの★と「既定」の字・他の行は › (#819 step7)
        await expect(root.locator('.mt-row.is-default', { hasText: '短い感想' }).locator('.mt-row-def-label')).toHaveText('既定');
        await expect(root.locator('.mt-row-def-label')).toHaveCount(1);
        await expect(root.locator('.mt-row', { hasText: '読書メモ（記事向け）' }).locator('.mt-row-go')).toHaveCount(1);
        await closeManage(page);
        await closeMemo(page);
        expect((await openMemo(page)).trim()).toBe('## ひとこと');
        await closeMemo(page);
        // 既定なし → コアの雛形 (# 題名)
        await openMemo(page);
        root = await openManage(page);
        await root.locator('.mt-none').click();
        await expect(root.locator('.mt-msg')).toHaveText('既定なしにしました。');
        await closeManage(page);
        await closeMemo(page);
        expect((await openMemo(page)).trim()).toBe('# 別の本');
        await expect.poll(() => remoteConfig(store)?.defaultId, { timeout: 15_000 }).toBeNull();
    });

    test('5: 途中で入れる: 未編集なら入れ替え・1行書いた後はカーソルの所に足す・既存のメモは足すだけ', async ({ page }) => {
        const mine = '---\nasin: B0PS000001\ntitle: "テスト漫画 1"\n---\n\n自分で書いた長文メモ\n';
        await boot(page, {
            files: {
                [OLD_PATH]: mine,
                'private/notes.json': JSON.stringify({ notes: { B0PS000001: { memo: '', rating: 0, hasDetailMemo: true } } }),
                'private/settings.json': JSON.stringify({ pluginConfig: { 'memo-templates': { v: 1, templates: [
                    { id: 'reading-memo', name: '読書メモ（記事向け）', body: BUILTIN + '\n' },
                    { id: 'tq', name: '問い', body: '## 問い\n' }
                ], defaultId: 'reading-memo' } } })
            }
        });
        // 未編集 → 入れ替わる
        await openMemo(page);
        await openSheet(page);
        await expect(sheet(page).locator('#book-memo-tpl-note')).toHaveText('まだ何も書いていないので、選んだ物と入れ替えます。');
        await sheetRows(page).filter({ hasText: '問い' }).click();
        await expect(sheet(page)).not.toHaveClass(/show/);
        expect((await getBookMemoValue(page)).trim()).toBe('## 問い');
        await closeMemo(page);

        // 1行書いてから → 足され、書いた行が残る
        await openMemo(page);
        await setBookMemoValue(page, '書いた1行');
        // カーソルを書いた行の途中へ (人の操作: 行を押して Home → → )。行は割れず、行の後ろに空行1つで足される (#819 step6)
        await page.locator('#book-memo-modal .CodeMirror-line', { hasText: '書いた1行' }).click();
        await page.keyboard.press('Home');
        await page.keyboard.press('ArrowRight');
        await page.keyboard.press('ArrowRight');
        await openSheet(page);
        await expect(sheet(page).locator('#book-memo-tpl-note')).toHaveText('カーソルのある行の後ろに足します。書いた文は消えません。');
        await sheetRows(page).filter({ hasText: '問い' }).click();
        const v = await getBookMemoValue(page);
        expect(v).toContain('書いた1行');
        expect(v).toContain('## 問い');
        expect(v.indexOf('書いた1行')).toBeLessThan(v.indexOf('## 問い'));
        expect(v).toContain('書いた1行\n\n## 問い'); // 行の途中にカーソルがあっても行は割れない
        await closeMemo(page);

        // 既存の長文メモ → 足すだけ
        const before = await openMemo(page, 'B0PS000001');
        expect(before.trim()).toBe('自分で書いた長文メモ');
        await openSheet(page);
        await expect(sheet(page).locator('#book-memo-tpl-note')).toHaveText('カーソルのある行の後ろに足します。書いた文は消えません。');
        await sheetRows(page).filter({ hasText: '問い' }).click();
        const after = await getBookMemoValue(page);
        expect(after).toContain('自分で書いた長文メモ');
        expect(after).toContain('## 問い');
    });

    test('6: 直す・消す: 1度目の「消す」の後キャンセルなら残る。消しても書いた長文メモは1字も変わらない', async ({ page }) => {
        const mine = '---\nasin: B0PS000001\ntitle: "テスト漫画 1"\n---\n\n## 問い\n自分で書いた\n';
        const { store } = await boot(page, {
            files: {
                [OLD_PATH]: mine,
                'private/notes.json': JSON.stringify({ notes: { B0PS000001: { memo: '', rating: 0, hasDetailMemo: true } } }),
                'private/settings.json': JSON.stringify({ pluginConfig: { 'memo-templates': { v: 1, templates: [
                    { id: 'reading-memo', name: '読書メモ（記事向け）', body: BUILTIN + '\n' },
                    { id: 'tq', name: '問い', body: '## 問い\n' }
                ], defaultId: 'reading-memo' } } })
            }
        });
        await openMemo(page);
        let root = await openManage(page);
        // 直す: 名前を変える
        await root.locator('.mt-row', { hasText: '問い' }).click();
        await root.locator('.mt-name').fill('問いと答え');
        await root.locator('.mt-save').click();
        await expect(root.locator('.mt-msg')).toHaveText('保存しました。');
        await expect.poll(() => remoteConfig(store)?.templates?.find((t) => t.id === 'tq')?.name, { timeout: 15_000 }).toBe('問いと答え');
        // 削除: 確かめの箱で［キャンセル］→ 残る
        const box = page.locator('.cfm-overlay');
        await root.locator('.mt-row', { hasText: '問いと答え' }).click();
        await root.locator('.mt-del').click();
        await expect(box).toContainText('テンプレート「問いと答え」を削除しますか？');
        await box.locator('button', { hasText: 'キャンセル' }).click();
        await root.locator('.mt-cancel').click();
        await expect(root.locator('.mt-row', { hasText: '問いと答え' })).toBeVisible();
        // ［削除］で消える
        await root.locator('.mt-row', { hasText: '問いと答え' }).click();
        await root.locator('.mt-del').click();
        await box.locator('.cfm-ok').click();
        await expect(root.locator('.mt-msg')).toHaveText('テンプレート「問いと答え」を削除しました。');
        await expect.poll(() => remoteConfig(store)?.templates?.map((t) => t.id), { timeout: 15_000 }).toEqual(['reading-memo']);
        await closeManage(page);
        await closeMemo(page);
        await openMemo(page);
        await openSheet(page);
        expect(await sheetLabels(page)).toEqual(['読書メモ（記事向け）']);
        expect(store.get(OLD_PATH)).toBe(mine);
    });

    test('標準操作: シートは Esc・枠外で自分だけ閉じ、長文メモのエディタは残る (docs/ui-standards/ops-table.md)', async ({ page }) => {
        await boot(page);
        await openMemo(page);
        await openSheet(page);
        await page.keyboard.press('Escape');
        await expect(sheet(page)).not.toHaveClass(/show/);
        await expect(page.locator('#book-memo-modal')).toHaveClass(/show/);
        await openSheet(page);
        await sheet(page).click({ position: { x: 5, y: 5 } });
        await expect(sheet(page)).not.toHaveClass(/show/);
        await expect(page.locator('#book-memo-modal')).toHaveClass(/show/);
        expect((await getBookMemoValue(page)).trim()).toBe(BUILTIN);
    });

    test('管理の面 (#819 step6・モック m3): 全画面で頭は「← 戻る／読書ノートのテンプレート」。トグル・アイコン・版は出さない。編集は「← 戻る」で一覧へ、一覧の「← 戻る」・Esc で元の所へ', async ({ page }) => {
        await boot(page);
        await openMemo(page);
        const root = await openManage(page);
        const title = page.locator('#book-memo-tpl-page-title');
        await expect(title).toHaveText('読書ノートのテンプレート');
        await expect(tplPage(page).locator('input[type=checkbox][role=switch], [data-act]')).toHaveCount(0);
        // 編集: 頭が変わり、← 戻るで一覧へ (面は閉じない)
        await root.locator('.mt-row').first().click();
        await expect(title).toHaveText('テンプレートを直す');
        await expect(root.locator('.mt-title')).toHaveCount(0);
        await page.locator('#book-memo-tpl-page-back').click();
        await expect(title).toHaveText('読書ノートのテンプレート');
        await expect(tplPage(page)).toHaveClass(/show/);
        // 新しく作る → Esc で一覧へ → Esc で面を閉じ、エディタが残る
        await root.locator('.mt-new').click();
        await expect(title).toHaveText('新しいテンプレート');
        await page.keyboard.press('Escape');
        await expect(title).toHaveText('読書ノートのテンプレート');
        await page.keyboard.press('Escape');
        await expect(tplPage(page)).not.toHaveClass(/show/);
        await expect(page.locator('#book-memo-modal')).toHaveClass(/show/);
        expect((await getBookMemoValue(page)).trim()).toBe(BUILTIN);
        await closeMemo(page);
        // 設定→Kindle・読書ノート→読書ノートのテンプレート → 同じ面。← 戻るで設定へ戻る
        await openSettingsByClick(page, 'longmemo-section');
        await page.locator('#longmemo-tpl-open').click();
        await expect(tplPage(page)).toHaveClass(/show/);
        await expect(page.locator('#book-memo-tpl-page-body .mt-root')).toBeVisible();
        await page.locator('#book-memo-tpl-page-back').click();
        await expect(tplPage(page)).not.toHaveClass(/show/);
        await expect(page.locator('#settings-modal')).toBeVisible();
        await expect(page.locator('#longmemo-tpl-row')).toBeVisible();
    });

    test('7: 無効で起動すると入口が出ず、# 題名に戻る', async ({ page }) => {
        await boot(page, { files: { 'private/settings.json': JSON.stringify({ disabledPlugins: ['memo-templates'] }) } },
            STANDARD_IDS.filter((id) => id !== 'memo-templates'));
        const v = await openMemo(page);
        expect(v.trim()).toBe('# 別の本');
        await page.locator('#book-memo-more-btn').click();
        await expect(page.locator('#book-memo-revert')).toBeVisible(); // 「…」は開いている
        await expect(page.locator('#book-memo-tpl-item')).toBeHidden();
    });

    test('9: 外部エディタの設定 (保存先＝この端末のフォルダ・bookMemoOpenWith=system) でも、既定の本文で書かれる', async ({ page, browserName }) => {
        test.skip(browserName !== 'chromium', 'この端末のフォルダは PC の Chrome/Edge だけ (ADR-046)');
        const DIR = 'memo819';
        await stubFolderPickerForTest(page, DIR);
        await seedLocalLibraryOnceForTest(page);
        await page.goto('index.html');
        await page.waitForFunction(() => window.bookshelf && window.bookshelf.userData && window.bookshelf.books.length > 0);
        await connectLocalFolderForTest(page);
        // つないだフォルダに標準プラグインが入り、読み込まれるまで待つ (起動の読込の道)
        await page.reload();
        await expect.poll(() => loadedPluginIds(page), { timeout: 30_000 }).toContain('memo-templates');
        const book = await page.evaluate(() => {
            const bs = window.bookshelf;
            bs.userData.settings.bookMemoOpenWith = 'system';
            const b = bs.books.find((x) => !(bs.userData.notes[x.asin] || {}).hasDetailMemo);
            return { asin: b.asin, title: b.title };
        });
        // 本の詳細の「長文メモを書く」を押す (人の操作の道)
        await page.evaluate((a) => { location.hash = `#book/${a}`; }, book.asin);
        await page.locator(`#book-detail-pane .memo-file-btn[data-asin="${book.asin}"]`).click();
        const path = await page.evaluate((b) => window.bookshelf.storage.bookMemoFullPath(b.asin, b.title), book);
        const text = await expect.poll(() => page.evaluate(async ([name, filePath]) => {
            try {
                let dir = await (await navigator.storage.getDirectory()).getDirectoryHandle(name);
                const parts = filePath.split('/');
                for (const p of parts.slice(0, -1)) dir = await dir.getDirectoryHandle(p);
                return await (await (await dir.getFileHandle(parts[parts.length - 1])).getFile()).text();
            } catch (_) { return ''; }
        }, [DIR, path]), { timeout: 15_000 }).toContain('## 要点\n\n## 感想\n\n## 引用');
        void text;
        await expect(page.locator('#book-memo-modal')).not.toHaveClass(/show/); // アプリ内エディタは開かない
    });

    test('8: 保存先の 0.3.0 (.seed 在り) は「更新あり」→更新する で、再読込なしに入口が出て組み込みの1つが★', async ({ page }) => {
        const { store } = await boot(page, { plugins: { 'memo-templates': v030() } });
        await expect.poll(() => page.evaluate(() => Array.isArray(window.bookshelf?.pluginLoader?.standardUpdates)), { timeout: 20_000 }).toBe(true);
        // 0.3.0 は一覧に出る (#819 のコアは forNew 無しも一覧に出す) が管理の画面は無い
        await openSettingsByClick(page, 'plugins-section');
        const card = page.locator('#plugin-list-section .plugin-row[data-plugin-id="memo-templates"]');
        await expect(card.locator('.plugin-update-badge')).toHaveText('更新あり');
        await pressOnPluginPage(page, 'memo-templates', 'update');
        const cfm = page.locator('.cfm-overlay');
        if (await cfm.isVisible().catch(() => false)) await cfm.locator('.cfm-ok').click();
        await expect(page.locator('.toast', { hasText: 'を更新しました' })).toBeVisible();
        await expect(card.locator('.plugin-update-badge')).toHaveCount(0);
        await expect.poll(() => store.get('plugins/memo-templates/manifest.json') || '').toContain(`"${JSON.parse(readFileSync(join(here, '../../plugins-sample/memo-templates/manifest.json'), 'utf8')).version}"`);
        await page.keyboard.press('Escape');

        const v = await openMemo(page);
        expect(v.trim()).toBe(BUILTIN);
        await openSheet(page); // 「…」の［テンプレートを挿入］から
        expect(await sheetLabels(page)).toEqual(['読書メモ（記事向け）']);
        expect(await starredLabels(page)).toEqual(['読書メモ（記事向け）']);
        await expect(sheet(page).locator('.book-memo-tpl-manage-btn')).toBeVisible();
    });
});
