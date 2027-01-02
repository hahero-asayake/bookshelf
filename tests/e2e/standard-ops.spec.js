// 標準操作マトリクス打鍵 (期待の表は docs/ui-standards/ops-table.md が正)
// 「閉じたい/戻りたい」の標準操作 (ESC / スマホ戻る=履歴統合 / 枠外クリック) が
// 全モーダル・シートで効くことを担保する。新しい面を作ったらここに行を足す。
import { test, expect } from './helpers/test-base.js';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { openSettingsByClick, openPluginSettingsByClick } from './helpers/settings.js';
import { openBookMemoInAppEditor, setBookMemoValue, getBookMemoValue, waitForBookMemoEditor, pressBookMemoBack, closeBookMemo } from './helpers/book-memo.js';
import { flushArtSave, getArtBlocks, waitForArtTextFsEditor, setArtTextFsEditorValue, openArtSheet, closeArtSheet, enterArtEdit, fillArtTitle, openArtLook, openArtPreview } from './helpers/art-editor.js';
import { mockSyncReady, triggerSyncConflict } from './helpers/sync.js';
import { openDrawer, openCommandPalette } from './helpers/nav.js';
import { shelfEditor } from './helpers/shelves-page.js';

const here = dirname(fileURLToPath(import.meta.url));
const fixtureUserData = readFileSync(join(here, '../fixtures/fixture-userdata.json'), 'utf-8');
const fixtureLibrary = readFileSync(join(here, '../fixtures/fixture-library.json'), 'utf-8');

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
    await page.waitForFunction(() => window.bookshelf && window.bookshelf.userData);
    await page.evaluate(() => { window.bookshelf.saveUserData = async () => {}; });
    // イシュー#35: 未接続のまま記事を編集させないガードを追加した。この E2E は dirHandle を持たない
    // LocalFS のまま動かすため実際には「未接続」判定になってしまい、#art-new 等が disabled になって
    // 打鍵できなくなる。接続済み相当にモックし (publish-article-editor.spec.js と同じパターン)、
    // 記事ストアの読み書きもメモリ上のマップへ差し替える (実 dirHandle が無いままだと
    // openPublishPagesModal() の load() が本当に失敗し、console.error が漏れて誤検知するため)。
    await page.evaluate(() => {
        const mem = new Map();
        const adapter = window.bookshelf.storage.adapter;
        adapter.readJSON = async (path) => (mem.has(path) ? JSON.parse(JSON.stringify(mem.get(path))) : null);
        adapter.writeJSON = async (path, data) => { mem.set(path, JSON.parse(JSON.stringify(data))); };
        // イシュー#35 (B-1): 長文メモの読込失敗を握り潰さなくしたため、実 dirHandle が無いこの E2E では
        // readText が「LocalFSAdapter: dirHandle not set」で本当に失敗し、テンプレート表示に落ちず
        // エディタが作られなくなる (修正後の正しい挙動)。長文メモを開く既存/新規テストが動くよう
        // readText/writeText もメモリ上のマップへ差し替える。
        adapter.readText = async (path) => (mem.has(path) ? mem.get(path) : null);
        adapter.writeText = async (path, text) => { mem.set(path, text); };
    });
    await mockSyncReady(page, true);
    return errors;
}

// ===== PC: ESC で閉じる =====
test('ESC: 設定・取込モーダルが閉じる (PC)', async ({ page }) => {
    const errors = await bootApp(page);
    await openSettingsByClick(page);
    await expect(page.locator('#settings-modal')).toHaveClass(/show/);
    await page.keyboard.press('Escape');
    await expect(page.locator('#settings-modal')).not.toHaveClass(/show/);
    await page.evaluate(() => window.bookshelf.showImportModal());
    await expect(page.locator('#import-modal')).toHaveClass(/show/);
    await page.keyboard.press('Escape');
    await expect(page.locator('#import-modal')).not.toHaveClass(/show/);
    expect(errors).toEqual([]);
});

test('ESC: プラグインの専用ページはページだけ閉じ、設定の一覧に戻る (PC・イシュー#943)', async ({ page }) => {
    const errors = await bootApp(page);
    await openSettingsByClick(page, 'plugins-section');
    await expect(page.locator('#plugins-page')).toHaveClass(/show/);
    await page.keyboard.press('Escape');
    await expect(page.locator('#plugins-page')).not.toHaveClass(/show/);
    await expect(page.locator('#settings-modal')).toHaveClass(/show/);
    expect(errors).toEqual([]);
});

// 本を選択している状態 (イシュー#1125)。終わり方の全部は shelf-select-bar-1125.spec.js が見る
async function startSelecting(page) {
    await page.evaluate(() => window.bookshelf.switchBookshelf('all'));
    await page.locator('#toggle-select-mode').click();
    await page.locator('#bookshelf .book-item').first().click();
    await expect(page.locator('#bulk-count')).toHaveText('1冊を選択中');
}

test('ESC/枠外クリック: 選択の帯の小窓は自分だけ閉じ、次の ESC で選択の状態だけが終わる (イシュー#1125)', async ({ page }) => {
    const errors = await bootApp(page);
    await startSelecting(page);
    const pop = page.locator('#bulk-shelf-popover');
    await page.locator('#bulk-add-shelf').click();
    await expect(pop).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(pop).toBeHidden();
    await page.locator('#bulk-add-shelf').click();
    await expect(pop).toBeVisible();
    await page.locator('#current-bookshelf-title').click();
    await expect(pop).toBeHidden();
    await expect(page.locator('#bulk-count')).toHaveText('1冊を選択中');
    await page.keyboard.press('Escape');
    await expect(page.locator('#bulk-bar')).toBeHidden();
    await expect(page.locator('body')).toHaveClass(/app-view-bookshelf/);
    expect(errors).toEqual([]);
});

test('ESC/枠外クリック/戻る: 本棚の画面の右上の「…」は自分だけ閉じ、戻るでは画面と一緒に閉じる (0冊の本棚でも同じ・イシュー#1129)', async ({ page }) => {
    const errors = await bootApp(page);
    const menu = page.locator('#shelf-more-menu');
    const more = page.locator('#shelf-more');
    for (const empty of [false, true]) {
        // 0冊の本棚は、この試験の中で1つ作る
        await page.evaluate((e) => {
            const bs = window.bookshelf;
            bs.switchBookshelf(e ? bs.bookshelfManager.create({ slug: 'ops-empty', name: '0冊の本棚' }).id : 'all');
        }, empty);
        await expect(page.locator('#shelf-empty-note')).toBeVisible({ visible: empty });
        await more.click();
        await expect(menu).toBeVisible();
        await page.keyboard.press('Escape');
        await expect(menu).toHaveCount(0);
        await expect(more).toBeFocused();
        await more.click();
        await expect(menu).toBeVisible();
        await page.locator('#current-bookshelf-title').click();
        await expect(menu).toHaveCount(0);
        await expect(page.locator('body')).toHaveClass(/app-view-bookshelf/);
    }
    await more.click();
    await expect(menu).toBeVisible();
    await page.goBack();
    await expect(page.locator('#current-bookshelf-title')).not.toHaveText('0冊の本棚');
    await expect(menu).toHaveCount(0);
    expect(errors).toEqual([]);
});

test('ESC/枠外クリック: 衝突ダイアログは選ばずに閉じる (破壊選択を既定にしない)', async ({ page }) => {
    const errors = await bootApp(page);
    await triggerSyncConflict(page, 'GitHub');
    await expect(page.locator('#sync-conflict-dialog')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.locator('#sync-conflict-dialog')).toBeHidden();
    // 枠外クリック
    await triggerSyncConflict(page, 'GitHub');
    await expect(page.locator('#sync-conflict-dialog')).toBeVisible();
    await page.locator('.cfm-overlay').click({ position: { x: 5, y: 5 } });
    await expect(page.locator('#sync-conflict-dialog')).toBeHidden();
    expect(errors).toEqual([]);
});

test('枠外クリック/Enter/ESC: confirmDialog の基本作法', async ({ page }) => {
    const errors = await bootApp(page);
    // 枠外 = false
    const p1 = page.evaluate(() => window.confirmDialog({ title: 'T', message: 'M' }));
    await page.locator('.cfm-overlay').click({ position: { x: 5, y: 5 } });
    expect(await p1).toBe(false);
    // Enter = true
    const p2 = page.evaluate(() => window.confirmDialog({ title: 'T', message: 'M' }));
    await page.locator('.cfm-box').waitFor();
    await page.keyboard.press('Enter');
    expect(await p2).toBe(true);
    expect(errors).toEqual([]);
});

// ===== イシュー#268: 見たまま編集の新しい面 (＋追加シート・見た目シート・ブロックの⋯メニュー・本棚/本の全画面) =====
// ESC/枠外クリックで「その面だけ」閉じ、記事エディタ (#publish-pages-modal) は残る。全画面の ESC は「完了」(②決裁)。
async function openEditorInEditMode(page) {
    await page.evaluate(() => { window.HubAuth.renderSignInButton = () => {}; });
    await page.evaluate(() => window.bookshelf.openPublishPagesModal());
    await page.click('#art-new');
    await fillArtTitle(page, '標準操作268');
    await enterArtEdit(page);
    await page.frameLocator('#art-canvas-frame').locator('.art-cv-ins-btn').last().waitFor();
}

// 構成A (イシュー#276): 600px以下は見た目/公開ボタンがヘッダーでなく下部バー (#art-bar-look/#art-bar-publish)
// にある。このファイルは390x844固定 (標準操作マトリクス) のため常に下部バー側だが、
// ヘッダー側が見えていればそちらを優先するフォールバックにして viewport 非依存にしておく。
async function clickLookBtn(page) {
    await openArtLook(page);
}
async function clickPublishHeader(page) {
    await page.click('#art-publish-header');
}

test('ESC/枠外クリック: ＋追加シートは自分だけ閉じ、エディタは残る (イシュー#268)', async ({ page }) => {
    const errors = await bootApp(page);
    await openEditorInEditMode(page);
    const frame = page.frameLocator('#art-canvas-frame');
    await frame.locator('.art-cv-ins-btn').last().click();
    await expect(page.locator('#art-add-sheet')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.locator('#art-add-sheet')).toBeHidden();
    await expect(page.locator('#publish-pages-modal')).toHaveClass(/show/);
    await frame.locator('.art-cv-ins-btn').last().click();
    await expect(page.locator('#art-add-sheet')).toBeVisible();
    await page.locator('#art-add-sheet .art-add-sheet-backdrop').click({ position: { x: 5, y: 5 } });
    await expect(page.locator('#art-add-sheet')).toBeHidden();
    await expect(page.locator('#publish-pages-modal')).toHaveClass(/show/);
    expect(errors).toEqual([]);
});

test('ESC/枠外クリック: 見た目シートは自分だけ閉じ、エディタは残る (イシュー#268)', async ({ page }) => {
    const errors = await bootApp(page);
    await openEditorInEditMode(page);
    await openArtLook(page);
    await expect(page.locator('#art-look-sheet')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.locator('#art-look-sheet')).toBeHidden();
    await expect(page.locator('#publish-pages-modal')).toHaveClass(/show/);
    await openArtLook(page);
    await page.locator('#art-look-sheet .art-add-sheet-backdrop').click({ position: { x: 5, y: 5 } });
    await expect(page.locator('#art-look-sheet')).toBeHidden();
    await expect(page.locator('#publish-pages-modal')).toHaveClass(/show/);
    expect(errors).toEqual([]);
});

test('ESC/枠外クリック: タグを選ぶ画面は自分だけ閉じ、エディタは残る (イシュー#784)', async ({ page }) => {
    const errors = await bootApp(page);
    await openEditorInEditMode(page);
    await clickPublishHeader(page); // #1065: タグの行は「仕上げとpush」の面に在る
    await page.click('#art-tag-row');
    await expect(page.locator('#art-tag-sheet')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.locator('#art-tag-sheet')).toBeHidden();
    await expect(page.locator('#publish-pages-modal')).toHaveClass(/show/);
    await page.click('#art-tag-row');
    await page.locator('#art-tag-sheet .art-add-sheet-backdrop').click({ position: { x: 5, y: 5 } });
    await expect(page.locator('#art-tag-sheet')).toBeHidden();
    await expect(page.locator('#publish-pages-modal')).toHaveClass(/show/);
    expect(errors).toEqual([]);
});

test('ESC/枠外クリック: 一覧の並び順と絞り込みの画面は自分だけ閉じ、一覧は残る (イシュー#785)', async ({ page }) => {
    const errors = await bootApp(page);
    await openEditorInEditMode(page);
    // 記事が1件ある一覧へ戻る (検索の行は記事が1件以上ある時だけ出る)
    await page.click('#art-back');
    if (!(await page.locator('#art-list-tools').isVisible())) await page.click('#art-back');
    await page.click('#art-list-sort-btn');
    await expect(page.locator('#art-list-sheet')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.locator('#art-list-sheet')).toBeHidden();
    await expect(page.locator('#publish-pages-modal')).toHaveClass(/show/);
    await page.click('#art-list-sort-btn');
    await expect(page.locator('#art-list-sheet')).toBeVisible();
    await page.locator('#art-list-sheet .art-add-sheet-backdrop').click({ position: { x: 5, y: 5 } });
    await expect(page.locator('#art-list-sheet')).toBeHidden();
    await expect(page.locator('#publish-pages-modal')).toHaveClass(/show/);
    expect(errors).toEqual([]);
});

test('ESC/枠外クリック: 表ボタンの行と列の欄は自分だけ閉じ、文章の全画面は残る (イシュー#770・#759-6)', async ({ page }) => {
    const errors = await bootApp(page);
    await openEditorInEditMode(page);
    const frame = page.frameLocator('#art-canvas-frame');
    await frame.locator('.art-cv-ins-btn').last().click();
    await page.locator('#art-add-sheet [data-block-type="text"]').click();
    await waitForArtTextFsEditor(page);
    const btn = page.locator('#art-blocks .editor-toolbar .mde-table-btn').first();
    await btn.click();
    await expect(page.locator('.mde-table-menu')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.locator('.mde-table-menu')).toHaveCount(0);
    await expect(page.locator('#art-edit-view')).toHaveAttribute('data-art-mode', 'form');
    await btn.click();
    await expect(page.locator('.mde-table-menu')).toBeVisible();
    await page.mouse.click(5, 5);
    await expect(page.locator('.mde-table-menu')).toHaveCount(0);
    await expect(page.locator('#publish-pages-modal')).toHaveClass(/show/);
    expect(errors).toEqual([]);
});

for (const [width, height] of [[390, 844], [1280, 800]]) {
    test(`ESC: 記事エディタは1段だけ戻って一覧に着き、次の ESC で画面が閉じる (幅${width}・イシュー#1215)`, async ({ page }) => {
        await page.setViewportSize({ width, height });
        const errors = await bootApp(page);
        await openEditorInEditMode(page);
        await page.keyboard.press('Escape');
        await expect(page.locator('#art-edit-view')).toBeHidden();
        await expect(page.locator('#art-list-view')).toBeVisible();
        await expect(page.locator('#publish-pages-modal')).toHaveClass(/show/);
        await page.keyboard.press('Escape');
        await expect(page.locator('#publish-pages-modal')).not.toHaveClass(/show/);
        expect(errors).toEqual([]);
    });
}

test('ESC/枠外クリック: ブロックの⋯メニューは自分だけ閉じ、全画面はESCで完了扱い (イシュー#268)', async ({ page }) => {
    const errors = await bootApp(page);
    await openEditorInEditMode(page);
    const frame = page.frameLocator('#art-canvas-frame');
    await frame.locator('.art-cv-ins-btn').last().click();
    await page.click('#art-add-sheet [data-block-type="shelf"]');
    await expect(page.locator('#art-edit-view')).toHaveAttribute('data-art-mode', 'form');
    // イシュー#770 (#759-1): PC でも本棚ブロックを足すと引き出しのシートが開く＝ESC はまずシートだけ閉じる
    await expect(page.locator('#art-drawer')).toHaveClass(/is-open/);
    await page.keyboard.press('Escape');
    await expect(page.locator('#art-drawer')).not.toHaveClass(/is-open/);
    await expect(page.locator('#art-edit-view')).toHaveAttribute('data-art-mode', 'form');
    await page.keyboard.press('Escape'); // 全画面の ESC = 完了 (ブロックは残る)
    await expect(page.locator('#art-edit-view')).toHaveAttribute('data-art-mode', 'edit');
    await expect(page.locator('#publish-pages-modal')).toHaveClass(/show/);
    expect((await getArtBlocks(page)).length).toBe(1);
    await frame.locator('.art-cv-more').first().click();
    await expect(page.locator('#art-blk-menu')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.locator('#art-blk-menu')).toBeHidden();
    await expect(page.locator('#publish-pages-modal')).toHaveClass(/show/);
    await frame.locator('.art-cv-more').first().click();
    await expect(page.locator('#art-blk-menu')).toBeVisible();
    await page.locator('#art-edit-view .art-hd').click({ position: { x: 2, y: 2 } }); // 枠外 (メニューの外) をクリック
    await expect(page.locator('#art-blk-menu')).toBeHidden();
    expect(errors).toEqual([]);
});

// 本棚ブロックの全画面を、本を3冊入れて開く (イシュー#1163)
async function openShelfFs(page) {
    await openEditorInEditMode(page);
    await page.frameLocator('#art-canvas-frame').locator('.art-cv-ins-btn').last().click();
    await page.click('#art-add-sheet [data-block-type="shelf"]');
    await expect(page.locator('#art-edit-view')).toHaveAttribute('data-art-mode', 'form');
    await openArtSheet(page);
    for (let i = 0; i < 3; i++) {
        await page.locator('#art-drawer-list .art-drawer-item').nth(i).click();
        await expect(page.locator('.art-fs-row')).toHaveCount(i + 1);
    }
    await closeArtSheet(page);
    await expect(page.locator('#art-drawer')).not.toHaveClass(/is-open/);
}

test('ESC/枠外クリック: 本棚ブロックの1冊の行の「…」は自分だけ閉じ、全画面は残る。次の ESC で全画面と［元に戻す］の知らせが一緒に消える (イシュー#1163)', async ({ page }) => {
    const errors = await bootApp(page);
    await openShelfFs(page);
    const more = page.locator('.art-fs-more').first();
    const menu = page.locator('#art-item-menu');
    await more.click();
    await expect(menu).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(menu).toBeHidden();
    await expect(more).toBeFocused();
    await more.click();
    await expect(menu).toBeVisible();
    await page.locator('#art-fs-title').click(); // 枠外
    await expect(menu).toBeHidden();
    await expect(page.locator('#art-edit-view')).toHaveAttribute('data-art-mode', 'form');
    await page.locator('.art-fs-grip').first().press('ArrowDown');
    const undo = page.locator('#toast-container').getByRole('button', { name: '元に戻す' });
    await expect(undo).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.locator('#art-edit-view')).toHaveAttribute('data-art-mode', 'edit');
    await expect(undo).toHaveCount(0);
    await expect(page.locator('#publish-pages-modal')).toHaveClass(/show/);
    expect(errors).toEqual([]);
});

// ===== スマホ: 戻る = 閉じてアプリに留まる (履歴統合) =====
test('ESC/枠外クリック: 記事エディタの ⋯ メニューと公開パネルは自分だけ閉じ、エディタは残る (イシュー#230)', async ({ page }) => {
    const errors = await bootApp(page);
    await page.evaluate(() => { window.HubAuth.renderSignInButton = () => {}; });
    await page.evaluate(() => window.bookshelf.openPublishPagesModal());
    await page.click('#art-new');
    await fillArtTitle(page, '標準操作');
    await flushArtSave(page);
    await page.click('#art-more-btn');
    await expect(page.locator('#art-more-menu')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.locator('#art-more-menu')).toBeHidden();
    await page.click('#art-more-btn');
    await page.mouse.click(640, 5);
    await expect(page.locator('#art-more-menu')).toBeHidden();
    await expect(page.locator('#publish-pages-modal')).toHaveClass(/show/);
    // イシュー#268: 公開はヘッダーの編集状態に出る
    await enterArtEdit(page);
    await page.click('#art-publish-header');
    await expect(page.locator('#art-publish-modal')).toHaveClass(/show/);
    await page.keyboard.press('Escape');
    await expect(page.locator('#art-publish-modal')).not.toHaveClass(/show/);
    await expect(page.locator('#publish-pages-modal')).toHaveClass(/show/);
    // #1065: 「仕上げとpush」は画面いっぱいの面＝枠外は無い。左上の ← で面だけ閉じる
    await page.click('#art-publish-header');
    const face = await page.locator('#art-publish-modal .art-pub-content').boundingBox();
    const vp = page.viewportSize();
    expect([Math.round(face.x), Math.round(face.y), Math.round(face.width), Math.round(face.height)]).toEqual([0, 0, vp.width, vp.height]);
    await page.click('#art-pub-close');
    await expect(page.locator('#art-publish-modal')).not.toHaveClass(/show/);
    await expect(page.locator('#publish-pages-modal')).toHaveClass(/show/);
    expect(errors).toEqual([]);
});

// イシュー#1065: 「送り先の設定」は、一覧と「仕上げとpush」の両方から開く1枚。どちらで開いても自分だけ閉じ、開いた口へ戻る
test('ESC/枠外クリック/戻る: 送り先の設定は自分だけ閉じ、開いた面 (一覧・仕上げとpush) は残る (イシュー#1065)', async ({ page }) => {
    const errors = await bootApp(page);
    await page.setViewportSize({ width: 390, height: 844 }); // 戻る (履歴統合) も見るのでスマホ幅
    await openEditorInEditMode(page);
    const sheet = page.locator('#art-target-sheet');
    const closeWays = async (opener, still) => {
        for (const how of ['Esc', '枠外', '完了', '戻る']) {
            await page.click(opener);
            await expect(sheet, how).toBeVisible();
            if (how === 'Esc') await page.keyboard.press('Escape');
            else if (how === '枠外') await sheet.locator('.art-add-sheet-backdrop').click({ position: { x: 5, y: 5 } });
            else if (how === '完了') await page.click('#art-target-sheet-done');
            else await page.goBack();
            await expect(sheet, how).toBeHidden();
            await still(how);
            await expect(page.locator(opener), `${how}: 開いた口へ戻る`).toBeFocused();
        }
    };
    await clickPublishHeader(page);
    await closeWays('#art-pub-target-change', (how) => expect(page.locator('#art-publish-modal'), how).toHaveClass(/show/));
    await page.click('#art-pub-close');
    await expect(page.locator('#art-publish-modal')).not.toHaveClass(/show/);
    await page.click('#art-back');
    await expect(page.locator('#art-list-view')).toBeVisible();
    await closeWays('#art-dest-open', async (how) => {
        await expect(page.locator('#publish-pages-modal'), how).toHaveClass(/show/);
        await expect(page.locator('#art-list-view'), how).toBeVisible();
    });
    expect(errors).toEqual([]);
});

// イシュー#1065: 広告の1枚は「仕上げとpush」の広告の行から開く。どの閉じ方でも自分だけ閉じ、面は残り、開いた口へ戻る
test('ESC/枠外クリック/戻る: 広告の1枚は自分だけ閉じ、「仕上げとpush」は残る (イシュー#1065)', async ({ page }) => {
    const errors = await bootApp(page);
    await page.setViewportSize({ width: 390, height: 844 }); // 戻る (履歴統合) も見るのでスマホ幅
    await openEditorInEditMode(page);
    await clickPublishHeader(page);
    const sheet = page.locator('#art-ad-sheet');
    for (const how of ['Esc', '枠外', '完了', '戻る']) {
        await page.click('#art-fin-ad-row');
        await expect(sheet, how).toBeVisible();
        if (how === 'Esc') await page.keyboard.press('Escape');
        else if (how === '枠外') await sheet.locator('.art-add-sheet-backdrop').click({ position: { x: 5, y: 5 } });
        else if (how === '完了') await page.click('#art-ad-sheet-done');
        else await page.goBack();
        await expect(sheet, how).toBeHidden();
        await expect(page.locator('#art-publish-modal'), `${how}: 面は残る`).toHaveClass(/show/);
        await expect(page.locator('#art-fin-ad-row'), `${how}: 開いた口へ戻る`).toBeFocused();
    }
    expect(errors).toEqual([]);
});

test.describe('スマホ戻る (履歴統合)', () => {
    test.use({ viewport: { width: 390, height: 844 } });

    test('設定モーダル: 戻るで閉じてアプリに留まる', async ({ page }) => {
        const errors = await bootApp(page);
        await openSettingsByClick(page);
        await expect(page.locator('#settings-modal')).toHaveClass(/show/);
        await page.goBack();
        await expect(page.locator('#settings-modal')).not.toHaveClass(/show/);
        expect(page.url()).toContain('index.html');
        expect(errors).toEqual([]);
    });

    test('取込モーダル: 戻るで閉じてアプリに留まる (2026-07-27 統合・再発防止)', async ({ page }) => {
        const errors = await bootApp(page);
        await page.evaluate(() => window.bookshelf.showImportModal());
        await expect(page.locator('#import-modal')).toHaveClass(/show/);
        await page.goBack();
        await expect(page.locator('#import-modal')).not.toHaveClass(/show/);
        expect(page.url()).toContain('index.html');   // about:blank へ離脱しない
        expect(errors).toEqual([]);
    });

    test('本を取り込むページ: 「←」で閉じても履歴が汚れない (直後の戻るでアプリ離脱しない)', async ({ page }) => {
        const errors = await bootApp(page);
        await page.evaluate(() => window.bookshelf.switchBookshelf('fixshelf'));
        await page.evaluate(() => window.bookshelf.showImportModal());
        await expect(page.locator('#import-modal')).toHaveClass(/show/);
        await page.setViewportSize({ width: 390, height: 844 }); // 「←」は狭い幅だけに在る (× は無い・#1180)
        await page.locator('#import-page-back').click();
        await expect(page.locator('#import-modal')).not.toHaveClass(/show/);
        await page.waitForTimeout(200);
        expect(page.url()).toContain('index.html');
        expect(errors).toEqual([]);
    });

    test('除外一覧モーダル: 戻るで閉じてアプリに留まる (C-281)', async ({ page }) => {
        const errors = await bootApp(page);
        await page.evaluate(() => window.bookshelf.showExclusionsModal());
        await expect(page.locator('#exclusions-modal')).toHaveClass(/show/);
        await page.goBack();
        await expect(page.locator('#exclusions-modal')).not.toHaveClass(/show/);
        expect(page.url()).toContain('index.html');
        expect(errors).toEqual([]);
    });

    test('キーボードショートカットの一覧: 戻る・×・枠外で閉じてアプリに留まる', async ({ page }) => {
        const errors = await bootApp(page);
        const m = page.locator('#shortcut-help-modal');
        await page.evaluate(() => window.bookshelf.showShortcutHelp());
        await expect(m).toHaveClass(/show/);
        await page.goBack();
        await expect(m).not.toHaveClass(/show/);
        expect(page.url()).toContain('index.html');
        await page.evaluate(() => window.bookshelf.showShortcutHelp());
        await expect(m).toHaveClass(/show/);
        await page.locator('#shortcut-help-close').click();
        await expect(m).not.toHaveClass(/show/);
        await page.evaluate(() => window.bookshelf.showShortcutHelp());
        await expect(m).toHaveClass(/show/);
        await page.mouse.click(5, 5);
        await expect(m).not.toHaveClass(/show/);
        expect(errors).toEqual([]);
    });

    test('設定→除外一覧: 戻るは除外一覧だけ閉じ、設定は残る (C-281)', async ({ page }) => {
        const errors = await bootApp(page);
        await openSettingsByClick(page, 'library-section');
        await expect(page.locator('#settings-modal')).toHaveClass(/show/);
        await page.evaluate(() => window.bookshelf.showExclusionsModal());
        await expect(page.locator('#exclusions-modal')).toHaveClass(/show/);
        await page.goBack();
        await expect(page.locator('#exclusions-modal')).not.toHaveClass(/show/);
        await expect(page.locator('#settings-modal')).toHaveClass(/show/);
        expect(errors).toEqual([]);
    });

    test('設定→プラグインの専用ページ: 戻るはページだけ閉じ、設定の一覧は残る (イシュー#943)', async ({ page }) => {
        const errors = await bootApp(page);
        await openSettingsByClick(page, 'plugins-section');
        await expect(page.locator('#plugins-page')).toHaveClass(/show/);
        await page.goBack();
        await expect(page.locator('#plugins-page')).not.toHaveClass(/show/);
        await expect(page.locator('#settings-modal')).toHaveClass(/show/);
        expect(errors).toEqual([]);
    });

    test('手動追加モーダル: 戻るで閉じる・×で閉じても履歴が汚れない (C-281)', async ({ page }) => {
        const errors = await bootApp(page);
        await page.evaluate(() => window.bookshelf.showAddBookModal());
        await expect(page.locator('#add-book-modal')).toHaveClass(/show/);
        await page.goBack();
        await expect(page.locator('#add-book-modal')).not.toHaveClass(/show/);
        expect(page.url()).toContain('index.html');
        // × で閉じたときは自前で積んだ履歴を掃除する (直後の戻るでアプリ離脱しない)
        await page.evaluate(() => window.bookshelf.showAddBookModal());
        await page.locator('#add-book-modal-close').click();
        await expect(page.locator('#add-book-modal')).not.toHaveClass(/show/);
        await page.waitForTimeout(200);
        expect(page.url()).toContain('index.html');
        expect(errors).toEqual([]);
    });

    test('本詳細シート: 戻るで閉じてアプリに留まる', async ({ page }) => {
        const errors = await bootApp(page);
        await page.evaluate(() => window.bookshelf.switchBookshelf('fixshelf'));
        await page.locator('#bookshelf .book-item').first().click();
        await expect(page.locator('body')).toHaveClass(/book-detail-pinned/);
        await page.goBack();
        await expect(page.locator('body')).not.toHaveClass(/book-detail-pinned/);
        expect(page.url()).toContain('index.html');
        expect(errors).toEqual([]);
    });

    // ===== C-281 全面棚卸しで統合した面 =====

    test('公開管理モーダル: 戻るで閉じてアプリに留まる (C-281)', async ({ page }) => {
        const errors = await bootApp(page);
        await page.evaluate(() => { window.HubAuth.renderSignInButton = () => {}; });
        await page.evaluate(() => window.bookshelf.openPublishPagesModal());
        await expect(page.locator('#publish-pages-modal')).toHaveClass(/show/);
        await page.goBack();
        await expect(page.locator('#publish-pages-modal')).not.toHaveClass(/show/);
        expect(page.url()).toContain('index.html');
        expect(errors).toEqual([]);
    });

    // イシュー#268: 見たまま編集の新しい面も戻る=その面だけ閉じる (全画面は「完了」扱い)
    test('記事エディタ: ＋追加シート・見た目シート・⋯メニューは戻るでその面だけ閉じ、エディタは残る (イシュー#268)', async ({ page }) => {
        const errors = await bootApp(page);
        await openEditorInEditMode(page);
        const frame = page.frameLocator('#art-canvas-frame');
        await frame.locator('.art-cv-ins-btn').last().click();
        await expect(page.locator('#art-add-sheet')).toBeVisible();
        await page.goBack();
        await expect(page.locator('#art-add-sheet')).toBeHidden();
        await expect(page.locator('#publish-pages-modal')).toHaveClass(/show/);
        await clickLookBtn(page);
        await expect(page.locator('#art-look-sheet')).toBeVisible();
        await page.goBack();
        await expect(page.locator('#art-look-sheet')).toBeHidden();
        await expect(page.locator('#publish-pages-modal')).toHaveClass(/show/);
        // #1065: 見た目は「仕上げとpush」の上に重なる＝次の戻るでその面だけ閉じ、エディタに戻る
        await expect(page.locator('#art-publish-modal')).toHaveClass(/show/);
        await page.goBack();
        await expect(page.locator('#art-publish-modal')).not.toHaveClass(/show/);
        await expect(page.locator('#art-edit-view')).toHaveAttribute('data-art-mode', 'edit');
        // ⋯メニュー (ブロックを1つ作ってから)。イシュー#276: 文章も挿入直後は全画面(EasyMDE)に入るため、
        // 戻る(=完了)で編集状態へ戻してからキャンバスの⋯を操作する
        await frame.locator('.art-cv-ins-btn').last().click();
        await page.click('#art-add-sheet [data-block-type="text"]');
        await expect(page.locator('#art-edit-view')).toHaveAttribute('data-art-mode', 'form');
        await page.goBack();
        await expect(page.locator('#art-edit-view')).toHaveAttribute('data-art-mode', 'edit');
        await frame.locator('.art-cv-more').first().click();
        await expect(page.locator('#art-blk-menu')).toBeVisible();
        await page.goBack();
        await expect(page.locator('#art-blk-menu')).toBeHidden();
        await expect(page.locator('#publish-pages-modal')).toHaveClass(/show/);
        expect(page.url()).toContain('index.html');
        expect(errors).toEqual([]);
    });

    test('記事エディタ: 本棚の全画面は戻るで「完了」扱いになり、エディタは残る (＋シート経由・⋯編集経由とも, イシュー#268)', async ({ page }) => {
        const errors = await bootApp(page);
        await openEditorInEditMode(page);
        const frame = page.frameLocator('#art-canvas-frame');
        await frame.locator('.art-cv-ins-btn').last().click();
        await page.click('#art-add-sheet [data-block-type="shelf"]');
        await expect(page.locator('#art-edit-view')).toHaveAttribute('data-art-mode', 'form');
        // X3(イシュー#529・A-c): +シート経由で本棚ブロックを足すと引き出し(art-sheet)が自動で開き、
        // 段がart-fsの上にもう1つ積まれる。戻る1回目は引き出しだけを閉じ(formは残る)、
        // 戻る2回目で全画面(art-fs)も閉じてedit扱いになる(#529 step2で軸③を実測・back-nav-matrix
        // A17/A18と同じ理由)。
        await page.goBack();
        await expect(page.locator('#art-edit-view')).toHaveAttribute('data-art-mode', 'form');
        await page.goBack();
        await expect(page.locator('#art-edit-view')).toHaveAttribute('data-art-mode', 'edit');
        await expect(page.locator('#publish-pages-modal')).toHaveClass(/show/);
        expect((await getArtBlocks(page)).length).toBe(1);
        // ⋯→編集 で開き直し、戻るで閉じる。公開記事モーダルはまだ残る (段飛ばししない・イシュー#279)
        await frame.locator('.art-cv-more').first().click();
        await page.click('#art-blk-menu [data-blk-act="edit"]');
        await expect(page.locator('#art-edit-view')).toHaveAttribute('data-art-mode', 'form');
        await page.goBack();
        await expect(page.locator('#art-edit-view')).toHaveAttribute('data-art-mode', 'edit');
        await expect(page.locator('#publish-pages-modal')).toHaveClass(/show/);
        expect(page.url()).toContain('index.html');
        expect(errors).toEqual([]);
    });

    // イシュー#279 (②承認4段構造): 編集→一覧→エディタを閉じる、の段を1回のgoBackで1段だけ
    // 閉じる。編集中のブロック追加は、一覧へ戻る前に保存される。
    test('記事エディタ: 本棚ブロックの1冊の行の「…」と［元に戻す］の知らせは、戻ると全画面と一緒に閉じる (イシュー#1163)', async ({ page }) => {
        const errors = await bootApp(page);
        await openShelfFs(page);
        await page.locator('.art-fs-grip').first().press('ArrowDown');
        const undo = page.locator('#toast-container').getByRole('button', { name: '元に戻す' });
        await expect(undo).toBeVisible();
        await page.locator('.art-fs-more').first().click();
        await expect(page.locator('#art-item-menu')).toBeVisible();
        await page.goBack();
        await expect(page.locator('#art-item-menu')).toBeHidden();
        await expect(undo).toHaveCount(0);
        await expect(page.locator('#art-edit-view')).toHaveAttribute('data-art-mode', 'edit');
        await expect(page.locator('#publish-pages-modal')).toHaveClass(/show/);
        expect(errors).toEqual([]);
    });

    test('記事エディタ (#771 artSwipeExit): 編集からの戻るは ← と同じ (保存して一覧)・次の戻るでエディタを閉じる', async ({ page }) => {
        const errors = await bootApp(page);
        await openEditorInEditMode(page);
        const frame = page.frameLocator('#art-canvas-frame');
        await frame.locator('.art-cv-ins-btn').last().click();
        await page.click('#art-add-sheet [data-block-type="text"]');
        await page.goBack(); // 文章ブロック全画面→完了→edit
        await expect(page.locator('#art-edit-view')).toHaveAttribute('data-art-mode', 'edit');
        await page.goBack(); // edit→一覧 (保存してから)
        await expect(page.locator('#art-list-view')).toBeVisible();
        await expect(page.locator('#publish-pages-modal')).toHaveClass(/show/);
        await expect(page.locator('#art-list .pp-row')).toHaveCount(1);
        await page.goBack(); // 一覧→エディタごと閉じる
        await expect(page.locator('#publish-pages-modal')).not.toHaveClass(/show/);
        expect(page.url()).toContain('index.html');
        expect(errors).toEqual([]);
    });

    test('記事エディタ: 戻るは全画面→編集→一覧→エディタを閉じる、の順に1段ずつ (イシュー#279・#1065 で閲覧の段が無い)', async ({ page }) => {
        const errors = await bootApp(page);
        await page.evaluate(() => localStorage.setItem('bookshelf.flag.artSwipeExit', '0')); // #771: 戻るを1段ずつ畳む道。← と同じ道は上の (#771) の test
        await openEditorInEditMode(page);
        const frame = page.frameLocator('#art-canvas-frame');
        await frame.locator('.art-cv-ins-btn').last().click();
        await page.click('#art-add-sheet [data-block-type="text"]');
        await page.goBack(); // 文章ブロック全画面→完了→edit
        await expect(page.locator('#art-edit-view')).toHaveAttribute('data-art-mode', 'edit');
        await expect(page.locator('#publish-pages-modal')).toHaveClass(/show/);

        await expect(page.locator('#art-list-view')).toBeHidden();
        expect((await getArtBlocks(page)).length).toBe(1);

        // 1段目: edit→一覧 (保存してから・エディタは残る)
        await page.goBack();
        await expect(page.locator('#art-list-view')).toBeVisible();
        await expect(page.locator('#art-edit-view')).toBeHidden();
        await expect(page.locator('#publish-pages-modal')).toHaveClass(/show/);
        await expect(page.locator('#art-list .pp-row')).toHaveCount(1); // 一覧に保存済みの記事が反映

        // 2段目: 一覧→エディタごと閉じ、元の画面(アプリ本体)に戻る
        await page.goBack();
        await expect(page.locator('#publish-pages-modal')).not.toHaveClass(/show/);
        expect(page.url()).toContain('index.html');
        expect(errors).toEqual([]);
    });

    // イシュー#276 step3: 文章ブロックも本棚・本と同じ全画面 (EasyMDE) に入るため、戻る/ESCとも「完了」扱いになる。
    test('記事エディタ: 文章ブロックの全画面 (EasyMDE) も戻る/ESCで「完了」扱いになり、エディタは残る (イシュー#276)', async ({ page }) => {
        const errors = await bootApp(page);
        await openEditorInEditMode(page);
        const frame = page.frameLocator('#art-canvas-frame');
        await frame.locator('.art-cv-ins-btn').last().click();
        await page.click('#art-add-sheet [data-block-type="text"]');
        await expect(page.locator('#art-edit-view')).toHaveAttribute('data-art-mode', 'form');
        await expect(page.locator('#art-fs-title')).toHaveText('文章を編集');
        await waitForArtTextFsEditor(page);
        await setArtTextFsEditorValue(page, 'ESCテスト本文');
        await page.keyboard.press('Escape');
        await expect(page.locator('#art-edit-view')).toHaveAttribute('data-art-mode', 'edit');
        expect((await getArtBlocks(page))[0].markdown).toBe('ESCテスト本文');
        // もう一度開いて今度は戻る (物理バック) で確認
        await frame.locator('.art-cv-more').first().click();
        await page.click('#art-blk-menu [data-blk-act="edit"]');
        await expect(page.locator('#art-edit-view')).toHaveAttribute('data-art-mode', 'form');
        await waitForArtTextFsEditor(page);
        await page.goBack();
        await expect(page.locator('#art-edit-view')).toHaveAttribute('data-art-mode', 'edit');
        await expect(page.locator('#publish-pages-modal')).toHaveClass(/show/);
        expect(errors).toEqual([]);
    });

    // イシュー#276 step1(C)・step3: 本棚・本・文章いずれの全画面でも「キャンセル」で変更があれば確認が出て、
    // その確認ダイアログ自体はESC/枠外クリックで「編集を続ける」(=閉じない) 扱いになる (confirmDialog既定動作)。
    test('記事エディタ: 全画面キャンセルの確認ダイアログはESC/枠外クリックで「編集を続ける」になる (イシュー#276)', async ({ page }) => {
        const errors = await bootApp(page);
        await openEditorInEditMode(page);
        const frame = page.frameLocator('#art-canvas-frame');
        await frame.locator('.art-cv-ins-btn').last().click();
        await page.click('#art-add-sheet [data-block-type="shelf"]');
        await expect(page.locator('#art-edit-view')).toHaveAttribute('data-art-mode', 'form');
        // 本を1冊追加 (変更あり状態を作る)
        await openArtSheet(page);
        await page.locator('#art-drawer-list .art-drawer-item').first().click();
        await closeArtSheet(page);
        await page.click('#art-fs-cancel');
        await expect(page.locator('.cfm-overlay')).toBeVisible();
        await page.keyboard.press('Escape');
        await expect(page.locator('.cfm-overlay')).toHaveCount(0);
        await expect(page.locator('#art-edit-view')).toHaveAttribute('data-art-mode', 'form'); // 閉じていない
        await page.click('#art-fs-cancel');
        await expect(page.locator('.cfm-overlay')).toBeVisible();
        await page.locator('.cfm-overlay').click({ position: { x: 5, y: 5 } }); // 枠外クリック
        await expect(page.locator('.cfm-overlay')).toHaveCount(0);
        await expect(page.locator('#art-edit-view')).toHaveAttribute('data-art-mode', 'form');
        expect(errors).toEqual([]);
    });

    test('公開管理→公開パネル: 戻るはパネルだけ閉じ、公開管理は残る (イシュー#230)', async ({ page }) => {
        const errors = await bootApp(page);
        await page.evaluate(() => { window.HubAuth.renderSignInButton = () => {}; });
        await page.evaluate(() => window.bookshelf.openPublishPagesModal());
        await page.click('#art-new');
        await enterArtEdit(page); // イシュー#268: 公開は編集状態のヘッダー (構成A・600px以下は下部バー)
        await clickPublishHeader(page);
        await expect(page.locator('#art-publish-modal')).toHaveClass(/show/);
        await page.goBack();
        await expect(page.locator('#art-publish-modal')).not.toHaveClass(/show/);
        await expect(page.locator('#publish-pages-modal')).toHaveClass(/show/);
        expect(errors).toEqual([]);
    });

    test('公開管理→プレビュー: 戻るはプレビューだけ閉じ、公開管理は残る (C-281)', async ({ page }) => {
        const errors = await bootApp(page);
        await page.evaluate(() => { window.HubAuth.renderSignInButton = () => {}; });
        await page.evaluate(() => window.bookshelf.openPublishPagesModal());
        await page.click('#art-new');
        // プレビューはブロックが1つ以上ないと警告のみで開かない (公開v2 S3) ため、文章ブロックを1つ追加する
        // イシュー#268: 追加は編集状態のキャンバスの＋→シート、
        await fillArtTitle(page, '戻る確認');
        await enterArtEdit(page);
        await page.frameLocator('#art-canvas-frame').locator('.art-cv-ins-btn').last().click();
        await page.click('#art-add-sheet [data-block-type="text"]');
        // イシュー#276: 文章も挿入直後は全画面(EasyMDE)に入るため、完了で編集状態へ戻してから操作する
        await expect(page.locator('#art-edit-view')).toHaveAttribute('data-art-mode', 'form');
        await page.click('#art-fs-done');
        await expect(page.locator('#art-edit-view')).toHaveAttribute('data-art-mode', 'edit');
        await flushArtSave(page);
        await openArtPreview(page); // #1065: 新しい形にプレビューの窓を開くボタンは無い (出る姿は「仕上げとpush」)。窓の戻るは見続ける
        await expect(page.locator('#pp-preview-modal')).toHaveClass(/show/);
        await page.goBack();
        await expect(page.locator('#pp-preview-modal')).not.toHaveClass(/show/);
        await expect(page.locator('#publish-pages-modal')).toHaveClass(/show/);
        expect(errors).toEqual([]);
    });

    test('本棚管理: Esc は編集の欄→ページの順に1つずつ、戻るはページごと閉じる (イシュー#1114)', async ({ page }) => {
        const errors = await bootApp(page);
        await page.evaluate(() => window.bookshelf.showBookshelfManager());
        await expect(page.locator('#shelves-page')).toHaveClass(/show/);
        await page.click('#add-bookshelf');
        await expect(shelfEditor(page)).toBeVisible();
        await page.keyboard.press('Escape');
        await expect(shelfEditor(page)).toHaveCount(0);
        await expect(page.locator('#shelves-page')).toHaveClass(/show/);
        await page.keyboard.press('Escape');
        await expect(page.locator('#shelves-page')).not.toHaveClass(/show/);
        await page.evaluate(() => window.bookshelf.showBookshelfManager());
        await page.locator('#shelves-page .shelf-name').first().click();
        await expect(shelfEditor(page)).toBeVisible();
        await page.goBack();
        await expect(page.locator('#shelves-page')).not.toHaveClass(/show/);
        expect(page.url()).toContain('index.html');
        expect(errors).toEqual([]);
    });

    test('コマンドパレット: 戻るで閉じてアプリに留まる (C-281)', async ({ page }) => {
        const errors = await bootApp(page);
        await openCommandPalette(page);
        await expect(page.locator('#command-palette')).toBeVisible();
        await page.goBack();
        await expect(page.locator('#command-palette')).toBeHidden();
        expect(page.url()).toContain('index.html');
        expect(errors).toEqual([]);
    });

    test('本を選択している時の帯: 「…」のメニューは ESC で自分だけ閉じ、戻るは選択の状態だけを終える (イシュー#1125)', async ({ page }) => {
        const errors = await bootApp(page);
        await page.setViewportSize({ width: 340, height: 844 }); // 幅360未満は、3つ目からの操作が「…」に入る
        await page.evaluate(() => { const s = document.getElementById('sort-order'); s.value = 'custom'; s.dispatchEvent(new Event('change', { bubbles: true })); });
        await startSelecting(page);
        const url = page.url();
        await page.locator('#bulk-more').click();
        await expect(page.locator('#bulk-more-menu')).toBeVisible();
        await page.keyboard.press('Escape');
        await expect(page.locator('#bulk-more-menu')).toHaveCount(0);
        await expect(page.locator('#bulk-count')).toHaveText('1冊を選択中');
        await page.goBack();
        await expect(page.locator('#bulk-bar')).toBeHidden();
        await expect(page.locator('body')).toHaveClass(/app-view-bookshelf/);
        expect(page.url()).toBe(url);
        expect(errors).toEqual([]);
    });

    test('ドロワー: 戻るで閉じてアプリに留まる (C-281)', async ({ page }) => {
        const errors = await bootApp(page);
        await openDrawer(page);
        await expect(page.locator('body')).toHaveClass(/drawer-open/);
        await page.goBack();
        await expect(page.locator('body')).not.toHaveClass(/drawer-open/);
        expect(page.url()).toContain('index.html');
        expect(errors).toEqual([]);
    });

    test('プラグイン1件のページ: 戻るで一覧へ戻り、アプリに留まる (C-281・イシュー#1165)', async ({ page }) => {
        const errors = await bootApp(page);
        await openPluginSettingsByClick(page, 'dark-theme');
        await expect(page.locator('#plugin-page-body')).toBeVisible();
        await page.goBack();
        await expect(page.locator('#plugin-page-body')).toBeHidden();
        await expect(page.locator('#plugins-page')).toHaveClass(/show/);
        expect(page.url()).toContain('index.html');
        expect(errors).toEqual([]);
    });

    // イシュー#1173: 打った字は自動で保存するので、「←」・戻る・Esc のどれも、確認を出さずに保存して閉じる
    // (「キャンセル」「完了」は無い)。「…」のメニューは、Esc・外を押す・戻るでメニューだけ閉じ、書く画面は残る。
    // 保存の永続化は readText/writeText のメモリMap (bootApp) 経由で、開き直して確かめる。
    test('読書ノート: 「←」・戻る・Esc は保存して閉じる (確認なし)。「…」は Esc・外・戻るでメニューだけ閉じる (イシュー#1173)', async ({ page }) => {
        const errors = await bootApp(page);
        const memo = page.locator('#book-memo-modal');
        const open = async () => { await openBookMemoInAppEditor(page); await expect(memo).toHaveClass(/show/); await waitForBookMemoEditor(page); };
        const closers = [
            ['「←」', () => pressBookMemoBack(page)],
            ['戻る', () => page.goBack()],
            ['Esc', () => page.keyboard.press('Escape')],
        ];

        await open();
        await page.goBack(); // 変えていない時も、確認なしで閉じる
        await expect(memo).not.toHaveClass(/show/);

        for (const [name, close] of closers) {
            await open();
            await setBookMemoValue(page, `${name}で閉じた本文`);
            await close();
            await expect(page.locator('.cfm-box'), `${name}で確認は出ない`).toHaveCount(0);
            await expect(memo, `${name}で閉じる`).not.toHaveClass(/show/);
            await open();
            expect(await getBookMemoValue(page), `${name}で閉じた後に開き直す`).toBe(`${name}で閉じた本文`);
            await closeBookMemo(page);
        }

        const menu = page.locator('#book-memo-more-menu');
        await open();
        for (const [name, close] of [
            ['Esc', () => page.keyboard.press('Escape')],
            ['外を押す', () => page.locator('#book-memo-fs-title').click()],
            ['戻る', () => page.goBack()],
        ]) {
            await page.locator('#book-memo-more-btn').click();
            await expect(menu).toBeVisible();
            await close();
            await expect(menu, `${name}でメニューが閉じる`).toBeHidden();
            await expect(memo, `${name}の後も書く画面は残る`).toHaveClass(/show/);
        }

        expect(errors.filter(e => !/easymde|fontawesome|cdn|net::ERR/i.test(e))).toEqual([]);
    });
});

// ===== 重なり管理役 (イシュー#367 step2): 小段階の面は data-layer (開いた順) と CSS の帯で重なり、決め打ち z-index を持たない =====
test('重なり管理役: アイコンピッカー (面の帯 1000+n) の上に confirmDialog (ダイアログ帯 1800+n) が積まれ、閉じると data-layer が外れる (PC)', async ({ page }) => {
    const errors = await bootApp(page);
    await page.evaluate(() => { window.__pick = window.bookshelf.openIconPicker({ title: 'テスト' }); });
    const picker = page.locator('#icon-picker-modal');
    await expect(picker).toHaveClass(/show/);
    await expect(picker).toHaveAttribute('data-layer', '0');
    expect(Number(await picker.evaluate((el) => getComputedStyle(el).zIndex))).toBe(1000); // 帯 1000+0 (旧 99999 !important ではない)
    await expect(picker.locator('.modal-content')).toHaveClass(/ov-md/); // ②決裁 2026-10-26: ピッカーは中
    await page.evaluate(() => { window.__cfm = window.confirmDialog({ title: '確認', message: 'テスト' }); });
    const cfm = page.locator('.cfm-overlay');
    await expect(cfm).toHaveAttribute('data-layer', '1');
    expect(Number(await cfm.evaluate((el) => getComputedStyle(el).zIndex))).toBe(1801);
    await expect(cfm.locator('.cfm-box')).toHaveClass(/ov-sm/);
    expect(await page.evaluate(() => window.overlays.stackInfo().map((f) => f.kind))).toEqual(['modal', 'dialog']);
    // 最前面は confirm (アイコンピッカーの中心点で elementFromPoint が .cfm-overlay 配下)
    expect(await page.evaluate(() => {
        const r = document.querySelector('#icon-picker-modal .modal-content').getBoundingClientRect();
        const top = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
        return !!(top && top.closest('.cfm-overlay'));
    })).toBe(true);
    await page.keyboard.press('Escape'); // confirm = cancel (下の面は残す)
    await expect(cfm).toHaveCount(0);
    expect(await page.evaluate(() => window.__cfm)).toBe(false);
    await expect(picker).toHaveClass(/show/);
    await expect(picker).toHaveAttribute('data-layer', '0');
    await page.keyboard.press('Escape'); // ピッカー = キャンセル (共通 ESC → ×)
    await expect(picker).not.toHaveClass(/show/);
    await expect(picker).not.toHaveAttribute('data-layer');
    expect(await page.evaluate(() => window.__pick)).toBeNull();
    expect(await page.evaluate(() => window.overlays.stackInfo())).toEqual([]);
    expect(errors).toEqual([]);
});
