// 記事エディタ (公開v2 S3, ADR-058 §11) の基本操作・プレビュー・公開結線を経路で検証する。
import { test, expect } from './helpers/test-base.js';
import { clickArtRowAct, artRowUrlLink, closeArtRowMenu } from './helpers/art-list.js';
import { setAllShelfBooksForTest } from './helpers/all-shelf.js';
import { canvas, addBlock, flushArtSave, flushArtRemoteNow, flushArtSaveAndRemote, getArtEditingId, getArtDraft, getArtBlocks, setArtDraftField, waitForArtTextFsEditor, setArtTextFsEditorValue, openArtPreview as openPreview, setArtPreviewStallMs, setArtPreviewHardDeadlineMs, runArtRenderList, runArtRenderPublishPanel, spyOnArtPublish, wasArtPublishCalled, openArtEditor, editArtBlockViaMenu, openArtSheet, closeArtSheet, openArtPublishPanelReopen, createArticlesAndRenderList } from './helpers/art-editor.js';
import { openBookMemoInAppEditor, hasBookMemoEditor, getBookMemoEditorContext } from './helpers/book-memo.js';
import { mockSyncReady, stubScheduleSync } from './helpers/sync.js';
import { stallLongMemoRead, releaseLongMemoRead } from './helpers/app-misc.js';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

// イシュー#896: この spec は今の道 (切り替え pubPerArticle '0'＝公開中の全記事を出し直す) の期待を守る。
// 記事ごとの道 ('1'・既定) の期待は tests/e2e/publish-independent-896.spec.js 側で見る。
test.beforeEach(async ({ page }) => {
    await page.addInitScript(() => { try { localStorage.setItem('bookshelf.flag.pubPerArticle', '0'); } catch (_) { /* noop */ } });
});

// イシュー#230: 「公開する」は公開パネルを開くだけになった。公開はパネルの「公開する」(#art-pub-go) で実行する。
// 公開前チェックの必須 (本1冊以上) を満たさない記事は、パネルを閉じて本ブロックを1つ実操作で置いてから公開する。
// 公開成功後もパネルは開いたまま (公開URLの表示とコピーのため)。続けてエディタを操作する前に閉じる
async function closePublishPanelIfOpen(page) {
    if (await page.locator('#art-publish-modal.show').count()) await page.click('#art-pub-close');
}

async function publishViaPanel(page) {
    if (await page.locator('#art-publish-modal.show').count()) await page.click('#art-pub-close');
    await openPublishPanel(page);
    await expect(page.locator('#art-publish-modal')).toHaveClass(/show/);
    if (await page.locator('#art-pub-go').isDisabled()) {
        await page.click('#art-pub-close');
        // X3(イシュー#528・②判断「案A」): 「本」単体ブロックの新規追加入口は無くなった。1冊入れるだけなら本棚ブロックで足りる。
        await addBlock(page, 'shelf', 'last');
        await openArtSheet(page);
        await page.locator('#art-drawer-list .art-drawer-item').first().click();
        await closeArtSheet(page);
        await openPublishPanel(page);
        await expect(page.locator('#art-pub-go')).toBeEnabled();
    }
    await page.click('#art-pub-go');
}

// イシュー#268: 見たまま編集UI。ブロック追加はキャンバス(iframe)の＋→#art-add-sheet。
// shelf/book/text いずれも全画面編集(form)に入る (イシュー#276 step3: 文章も#247のEasyMDEを流用する全画面に統一・
// その場入力は廃止)。shelf/bookは旧フォームの該当ブロックと本の引き出し、textはEasyMDE(長文メモと同じ)が出る。

// 全画面編集(form)中ならヘッダー操作の前に「完了」で編集状態へ戻す
async function leaveForm(page) {
    // イシュー#770(#759-1): PC でも引き出しが真ん中のシートで開き、幕が「完了」を覆う＝先にシートを閉じる。
    if ((page.viewportSize()?.width ?? 0) > 900) await closeArtSheet(page);
    const done = page.locator('#art-fs-done');
    if (await done.isVisible()) await done.click();
}

// 文章ブロックの全画面 (EasyMDE) へ markdown を書き込み、完了で編集状態へ戻す
// (イシュー#276 step3: canvas内 .art-cv-ta のその場入力を置き換え)。
async function fillTextBlock(page, markdown) {
    await waitForArtTextFsEditor(page);
    await setArtTextFsEditorValue(page, markdown);
    await leaveForm(page);
}
// 編集状態を「完了」で閉じ閲覧状態に戻す。
// 構成A (イシュー#276): 600px以下は完了ボタンがヘッダーでなく下部バー (#art-bar-done) にある。
async function clickDone(page) {
    const headerBtn = page.locator('#art-mode-done');
    if (await headerBtn.isVisible()) await headerBtn.click();
    else await page.click('#art-bar-done');
}
// 公開パネルは編集状態のヘッダー #art-publish-header から開く。
// 構成A (イシュー#276): 600px以下は公開ボタンがヘッダーでなく下部バー (#art-bar-publish) にある。
async function openPublishPanel(page) {
    await leaveForm(page);
    const edit = page.locator('#art-mode-edit');
    if (await edit.isVisible()) await edit.click();
    const headerBtn = page.locator('#art-publish-header');
    if (await headerBtn.isVisible()) await headerBtn.click();
    else await page.click('#art-bar-publish');
}
// プレビューは記事メニュー ⋯ →「表示幅を切り替えて見る」
// openPreview本体はU9 G3-3(イシュー#553)でtests/e2e/helpers/art-editor.jsのopenArtPreviewへ集約した(ロジック不変)。
async function goBack(page) {
    await leaveForm(page);
    await page.click('#art-back');
}

const here = dirname(fileURLToPath(import.meta.url));
const fixtureUserData = readFileSync(join(here, '../fixtures/fixture-userdata.json'), 'utf-8');
const fixtureLibrary = readFileSync(join(here, '../fixtures/fixture-library.json'), 'utf-8');

// initialArticlesJSON: page.reload() 後の再接続を模すため articles.json 相当の初期値を注入したい
// ときだけ渡す (イシュー#135「オン→保存→リロード→オンのまま」検証、bootApp の Map は reload で消えるため
// 前回の writeJSON 結果を Node 側で退避→再注入する必要がある)。
async function bootApp(page, initialArticlesJSON) {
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
    await page.evaluate(() => { window.HubAuth.renderSignInButton = () => {}; });
    // LocalFSAdapter は実 dirHandle を持たない (picker 未操作) ため、記事ストアの読み書きだけ
    // メモリ上のマップへ差し替える (userData/library とは独立した private/publish/articles.json のみ対象)。
    await page.evaluate((initial) => {
        const mem = new Map();
        if (initial) mem.set('private/publish/articles.json', initial);
        const adapter = window.bookshelf.storage.adapter;
        adapter.readJSON = async (path) => (mem.has(path) ? JSON.parse(JSON.stringify(mem.get(path))) : null);
        adapter.writeJSON = async (path, data) => { mem.set(path, JSON.parse(JSON.stringify(data))); };
    }, initialArticlesJSON || null);
    // イシュー#35: 未接続のまま記事を編集させないガードを追加した。この E2E は dirHandle を持たない
    // LocalFS のまま記事ストアだけメモリ差替で動かす都合上、実際には「未接続」判定になってしまうため、
    // 接続済み相当にモックする (bootAppForPublish 等で既に使われているのと同じパターン)。
    await mockSyncReady(page, true);
    return errors;
}

// イシュー#155: 本棚が1つも無い (all 本棚すら無い) 状態を模す。_artResolveSourceShelfId() の
// 自己修復が効かない唯一のケースであり、この状態でのみ shelfId:null が生まれ得る。
async function bootAppNoShelves(page, initialArticlesJSON) {
    const errors = [];
    page.on('console', (msg) => { if (msg.type() === 'error') errors.push(msg.text()); });
    page.on('pageerror', (err) => errors.push(String(err)));
    const userData = JSON.parse(fixtureUserData);
    userData.bookshelves = [];
    await page.addInitScript(([userDataStr, library]) => {
        localStorage.setItem('virtualBookshelf_userData', userDataStr);
        localStorage.setItem('virtualBookshelf_library', library);
        localStorage.setItem('bookshelf_sync', JSON.stringify({ method: 'local' }));
    }, [JSON.stringify(userData), fixtureLibrary]);
    await page.goto('index.html');
    await page.waitForFunction(() => window.bookshelf && window.bookshelf.userData);
    await page.evaluate(() => { window.bookshelf.saveUserData = async () => {}; });
    await page.evaluate(() => { window.HubAuth.renderSignInButton = () => {}; });
    await page.evaluate((initial) => {
        const mem = new Map();
        if (initial) mem.set('private/publish/articles.json', initial);
        const adapter = window.bookshelf.storage.adapter;
        adapter.readJSON = async (path) => (mem.has(path) ? JSON.parse(JSON.stringify(mem.get(path))) : null);
        adapter.writeJSON = async (path, data) => { mem.set(path, JSON.parse(JSON.stringify(data))); };
    }, initialArticlesJSON || null);
    await mockSyncReady(page, true);
    return errors;
}

// イシュー#59: 実データ相当(783冊)の引き出しでビューポート収まりを検証するため、userData の
// "all" 特殊本棚(books配列)と library の両方に count 冊のダミーを注入する。_artRenderDrawer は
// shelf.books を直接参照するため、library だけ増やしても引き出しには反映されない (実測済み)。
function buildManyBooksFixtures(count) {
    const userData = JSON.parse(fixtureUserData);
    const library = JSON.parse(fixtureLibrary);
    const books = [];
    const asins = [];
    for (let i = 1; i <= count; i++) {
        const asin = `B${String(i).padStart(9, '0')}`;
        asins.push(asin);
        books.push({
            asin, title: `ダミー本 ${i} 〜長めのタイトルで折返しも確認する用〜`, authors: `著者${i % 37}`,
            acquiredTime: 1700000000000 + i * 1000, readStatus: 'READ',
            productImage: '', source: 'fixture', addedDate: 1700000000000 + i * 1000
        });
    }
    library.books = books;
    library.metadata = { ...library.metadata, totalBooks: books.length };
    setAllShelfBooksForTest(userData, asins);
    return { userData: JSON.stringify(userData), library: JSON.stringify(library) };
}

async function bootAppWithManyBooks(page, count = 800) {
    const errors = [];
    page.on('console', (msg) => { if (msg.type() === 'error') errors.push(msg.text()); });
    page.on('pageerror', (err) => errors.push(String(err)));
    const { userData, library } = buildManyBooksFixtures(count);
    await page.addInitScript(([u, l]) => {
        localStorage.setItem('virtualBookshelf_userData', u);
        localStorage.setItem('virtualBookshelf_library', l);
        localStorage.setItem('bookshelf_sync', JSON.stringify({ method: 'local' }));
    }, [userData, library]);
    await page.goto('index.html');
    await page.waitForFunction(() => window.bookshelf && window.bookshelf.userData);
    await page.evaluate(() => { window.bookshelf.saveUserData = async () => {}; });
    await page.evaluate(() => { window.HubAuth.renderSignInButton = () => {}; });
    await page.evaluate(() => {
        const mem = new Map();
        const adapter = window.bookshelf.storage.adapter;
        adapter.readJSON = async (path) => (mem.has(path) ? JSON.parse(JSON.stringify(mem.get(path))) : null);
        adapter.writeJSON = async (path, data) => { mem.set(path, JSON.parse(JSON.stringify(data))); };
    });
    await mockSyncReady(page, true);
    return errors;
}

// イシュー#165: 900px以下では本の引き出しがボトムシート化され既定で閉じているため、
// #art-drawer-list の項目を直接クリックする既存テストは先にシートを開く必要がある。
// イシュー#166: FAB廃止によりシートを開く入口はブロック内の追加ボタンに一本化された。
// 900px超は art-side が常時表示 (is-open は無関係) のためクリックしても無害。
async function ensureDrawerSheetOpen(page) {
    const isOpen = await page.evaluate(() => {
        const el = document.getElementById('art-drawer');
        return !!(el && el.classList.contains('is-open'));
    });
    if (isOpen) return;
    const addBtn = page.locator('.art-shelf-add').last();
    if (await addBtn.count()) await addBtn.click();
}

// 開いたままだと #art-sheet-scrim (pointer-events:auto) が以降の操作 (ドラッグ・tap等) を
// 遮って intercepts pointer events で失敗する。本を選び終えたら必ず対で呼ぶ。
async function closeDrawerSheetIfOpen(page) {
    const isOpen = await page.evaluate(() => {
        const el = document.getElementById('art-drawer');
        return !!(el && el.classList.contains('is-open'));
    });
    if (isOpen) { await page.keyboard.press('Escape'); await page.waitForTimeout(300); }
}

test.describe('記事エディタ: 作成→編集の基本経路', () => {
    test('新規作成→タイトル/タグ入力→自動保存され一覧に反映される', async ({ page }) => {
        const errors = await bootApp(page);
        await page.evaluate(() => window.bookshelf.openPublishPagesModal());
        await page.click('#art-new');
        await expect(page.locator('#art-edit-view')).toBeVisible();

        await page.fill('#art-title', 'わたしを構成する10冊');
        // イシュー#230: タグは公開パネルの「タグ」セクションで付ける
        await openPublishPanel(page);
        // イシュー#784 案1: 公開パネルのタグは「タグ」の行→タグを選ぶ画面で付け、［完了］で公開パネルへ戻る
        await page.click('#art-pub-tag-row');
        await expect(page.locator('#art-tag-sheet')).toBeVisible();
        await page.locator('#art-tag-new').fill('SF');
        await page.locator('#art-tag-new').press('Enter');
        await page.click('#art-tag-sheet-done');
        await expect(page.locator('#art-publish-modal')).toBeVisible();
        await expect(page.locator('#art-pub-tag-list .art-pub-tag-name')).toHaveText(['SF']);
        await page.click('#art-pub-close');

        // debounce (600ms) 経過を待って保存完了を確認
        await flushArtSaveAndRemote(page);
        await expect(page.locator('#art-save-status')).toHaveText(/^(保存しました|✓ 保存済み \d{1,2}:\d{2})$/, { timeout: 3000 }); // #771 ④

        await closePublishPanelIfOpen(page);
        await goBack(page);
        await expect(page.locator('#art-list-view')).toBeVisible();
        await expect(page.locator('#art-list .pp-row-title')).toContainText('わたしを構成する10冊');
        expect(errors).toEqual([]);
    });

    test('本棚ブロックを追加し、本の引き出しから本を配置できる (同じ本を複数回)', async ({ page }) => {
        const errors = await bootApp(page);
        await page.evaluate(() => window.bookshelf.openPublishPagesModal());
        await page.click('#art-new');

        // ブロックを追加 → 本棚 (イシュー#268: 全画面編集に入り、本の引き出しが出る)
        await addBlock(page, 'shelf', 'first');
        await expect(page.locator('#art-fs-title')).toHaveText('本棚を編集');
        await expect(page.locator('.art-block.is-fs-target')).toHaveCount(1);
        // 本の引き出しに (all=5冊) 表示される
        await expect(page.locator('#art-drawer-list .art-drawer-item')).toHaveCount(5);

        // 引き出しの本を2回クリック (同じ本を多重配置できる, §11.1)
        const firstDrawerBook = page.locator('#art-drawer-list .art-drawer-item').first();
        await firstDrawerBook.click();
        await firstDrawerBook.click();
        await expect(page.locator('.art-shelf-item')).toHaveCount(2);

        await flushArtSaveAndRemote(page);
        await expect(page.locator('#art-save-status')).toHaveText(/^(保存しました|✓ 保存済み \d{1,2}:\d{2})$/, { timeout: 3000 }); // #771 ④
        expect(errors).toEqual([]);
    });

    test('文章ブロックは長文メモと同じEasyMDEの全画面で編集できる (イシュー#276 step3)', async ({ page }) => {
        const errors = await bootApp(page);
        await page.evaluate(() => window.bookshelf.openPublishPagesModal());
        await page.click('#art-new');

        await addBlock(page, 'text', 'first');
        await expect(page.locator('#art-fs-title')).toHaveText('文章を編集');
        await expect(page.locator('.art-fs-text-editor .CodeMirror')).toBeVisible();
        await fillTextBlock(page, '## はじめに\n\n本文。');
        await expect(page.locator('#art-edit-view')).toHaveAttribute('data-art-mode', 'edit'); // 完了で戻る
        const markdown = (await getArtBlocks(page))[0].markdown;
        expect(markdown).toBe('## はじめに\n\n本文。');
        await flushArtSaveAndRemote(page);
        await expect(page.locator('#art-save-status')).toHaveText(/^(保存しました|✓ 保存済み \d{1,2}:\d{2})$/, { timeout: 3000 }); // #771 ④
        expect(errors).toEqual([]);
    });

    test('記事を削除すると一覧から消える', async ({ page }) => {
        const errors = await bootApp(page);
        await page.evaluate(() => window.bookshelf.openPublishPagesModal());
        await page.click('#art-new');
        await page.fill('#art-title', '削除するテスト記事');
        await flushArtSaveAndRemote(page);
        await expect(page.locator('#art-save-status')).toHaveText(/^(保存しました|✓ 保存済み \d{1,2}:\d{2})$/, { timeout: 3000 }); // #771 ④
        await closePublishPanelIfOpen(page);
        await page.click('#art-more-btn'); // イシュー#230: 削除・公開の取消は ⋯ メニューの中
        await page.click('#art-del');
        await page.click('.cfm-ok');
        await expect(page.locator('#art-list-view')).toBeVisible();
        await expect(page.locator('#art-list')).not.toContainText('削除するテスト記事');
        expect(errors).toEqual([]);
    });
});

// イシュー#142: リモートPUTを10秒デバウンスする分の喪失窓対策。localStorage への下書き同期保存と、
// 次回エディタを開いた時の復元経路 (拾ったら即リモートへフラッシュして下書きを消す) を検証する。
test.describe('記事下書きの localStorage バックアップと復元 (イシュー#142)', () => {
    test('新規記事: リモート未反映のまま下書きが残っていれば、次に「新規作成」を開いた時に復元され、復元後は自動でリモートへ保存される', async ({ page }) => {
        const errors = await bootApp(page);
        await page.evaluate(() => window.bookshelf.openPublishPagesModal());

        // 事前に下書きを直接 localStorage に置く (リモートPUT前にタブが閉じた状況を模す)
        await page.evaluate(() => {
            localStorage.setItem('bookshelf_art_draft_new', JSON.stringify({
                id: null,
                updatedAt: Date.now(),
                draft: { title: '下書きから復元されたタイトル', tags: [], blocks: [], theme: { layout: 'book-a-shelf-a', color: 'aqua-white' }, sourceShelfId: null }
            }));
        });

        await page.click('#art-new');
        // 下書きが即座に画面へ反映されている (リロード不要)
        await expect(page.locator('#art-title')).toHaveValue('下書きから復元されたタイトル');
        // 復元は自動でリモートへフラッシュされ、下書きが消える設計
        await expect(page.locator('#art-save-status')).toHaveText(/^(保存しました|✓ 保存済み \d{1,2}:\d{2})$/, { timeout: 3000 }); // #771 ④
        const remainingDraft = await page.evaluate(() => localStorage.getItem('bookshelf_art_draft_new'));
        expect(remainingDraft).toBeNull();
        expect(errors).toEqual([]);
    });

    test('編集中は入力のたび localStorage に下書きが同期保存され、リモート保存完了後は消える', async ({ page }) => {
        const errors = await bootApp(page);
        await page.evaluate(() => window.bookshelf.openPublishPagesModal());
        await page.click('#art-new');
        await page.fill('#art-title', '下書き保存対象');
        // メモリ反映 (_artFlushSave) 直後、リモートフラッシュ前でも下書きは既に保存されている
        await flushArtSave(page);
        const draftDuringEdit = await page.evaluate((id) => JSON.parse(localStorage.getItem(`bookshelf_art_draft_${id}`)).draft.title, await getArtEditingId(page));
        expect(draftDuringEdit).toBe('下書き保存対象');

        await flushArtRemoteNow(page);
        await expect(page.locator('#art-save-status')).toHaveText(/^(保存しました|✓ 保存済み \d{1,2}:\d{2})$/, { timeout: 3000 }); // #771 ④
        const draftAfterSave = await page.evaluate((id) => localStorage.getItem(`bookshelf_art_draft_${id}`), await getArtEditingId(page));
        expect(draftAfterSave).toBeNull();
        expect(errors).toEqual([]);
    });
});

test.describe('記事エディタ: プレビュー (PublishArticleGenerator をブラウザ内で呼ぶボタン式)', () => {
    test('ブロックを1つも追加していない状態で押すと警告のみ (モーダルは開かない)', async ({ page }) => {
        const errors = await bootApp(page);
        await page.evaluate(() => window.bookshelf.openPublishPagesModal());
        await page.click('#art-new');
        await openPreview(page);
        await expect(page.locator('#pp-preview-modal')).not.toHaveClass(/show/);
        expect(errors).toEqual([]);
    });

    test('文章+本棚ブロックを追加してプレビューすると、タイトル・本文・本のタイトルが反映される', async ({ page }) => {
        const errors = await bootApp(page);
        await page.evaluate(() => window.bookshelf.openPublishPagesModal());
        await page.click('#art-new');
        await page.fill('#art-title', 'わたしを構成する10冊');

        await addBlock(page, 'text', 'first');
        await fillTextBlock(page, '## はじめに\n\n本文サンプル。');

        await addBlock(page, 'shelf', 'last');
        await page.locator('#art-drawer-list .art-drawer-item').first().click();
        // イシュー#770 (#759-1): PC でも引き出しは真ん中のシート＝本棚ブロックで開いたままの幕を閉じてから次を押す
        await closeArtSheet(page);

        await openPreview(page);
        await expect(page.locator('#pp-preview-modal')).toHaveClass(/show/);
        // イシュー#160: _renderBlocks がブロック境界でマクロタスクへ yield するようになった
        // (メインスレッド占有中でも進捗表示がpaintされる保険実装) ため、モーダル表示直後は
        // まだ生成中の可能性がある。完了(「生成中」の非表示)を待ってから読む。
        await expect.poll(() => page.evaluate(() => document.getElementById('pp-preview-progress')?.hidden ?? true))
            .toBe(true);
        const srcdoc = await page.evaluate(() => document.getElementById('pp-preview-frame').srcdoc);
        expect(srcdoc).toContain('わたしを構成する10冊');
        expect(srcdoc).toContain('はじめに');
        expect(srcdoc).toContain('フィクスチャの本 1');
        expect(srcdoc).toContain('legal/terms.html');       // フッター法務リンク (WP-B5)
        expect(srcdoc).not.toContain('生成できませんでした');
        expect(srcdoc).not.toContain('プレビュー失敗');
        expect(errors).toEqual([]);
    });

    test('星(評価)トグルをオンにするとプレビューに ★★★☆☆ と aria-label が反映される (イシュー#135)', async ({ page }) => {
        const errors = await bootApp(page);
        await page.evaluate(() => window.bookshelf.openPublishPagesModal());
        await page.click('#art-new');
        await addBlock(page, 'shelf', 'first');
        await page.locator('#art-drawer-list .art-drawer-item').first().click(); // B000000001 (rating:5)
        // イシュー#770 (#759-1): PC でも引き出しは真ん中のシート＝本棚ブロックで開いたままの幕を閉じてから次を押す
        await closeArtSheet(page);

        await page.locator('.art-item-show-toggle[data-show-key="rating"]').first().click();

        await openPreview(page);
        await expect(page.locator('#pp-preview-modal')).toHaveClass(/show/);
        // イシュー#160: _renderBlocks がブロック境界でマクロタスクへ yield するようになった
        // (メインスレッド占有中でも進捗表示がpaintされる保険実装) ため、モーダル表示直後は
        // まだ生成中の可能性がある。完了(「生成中」の非表示)を待ってから読む。
        await expect.poll(() => page.evaluate(() => document.getElementById('pp-preview-progress')?.hidden ?? true))
            .toBe(true);
        const srcdoc = await page.evaluate(() => document.getElementById('pp-preview-frame').srcdoc);
        expect(srcdoc).toContain('class="bk-rating"');
        expect(srcdoc).toContain('aria-label="評価 5/5"');
        expect(srcdoc).not.toContain('生成できませんでした');
        expect(errors).toEqual([]);
    });

    test('未保存の編集 (自動保存の debounce 中) もプレビューへ反映される', async ({ page }) => {
        const errors = await bootApp(page);
        await page.evaluate(() => window.bookshelf.openPublishPagesModal());
        await page.click('#art-new');
        await addBlock(page, 'text', 'first');
        // debounce (600ms) が経過する前に即プレビューを押す
        await fillTextBlock(page, '# まだ保存されていない見出し');
        await openPreview(page);
        // イシュー#160: _renderBlocks がブロック境界でマクロタスクへ yield するようになった
        // (メインスレッド占有中でも進捗表示がpaintされる保険実装) ため、クリック直後は
        // まだ生成中の可能性がある。完了(「生成中」の非表示)を待ってから読む。
        await expect.poll(() => page.evaluate(() => document.getElementById('pp-preview-progress')?.hidden ?? true))
            .toBe(true);
        const srcdoc = await page.evaluate(() => document.getElementById('pp-preview-frame').srcdoc);
        expect(srcdoc).toContain('まだ保存されていない見出し');
        expect(errors).toEqual([]);
    });

    // イシュー#152: 失敗時に理由が空欄のまま表示される設計 (result.errors[0] || '') が、
    // 20時間の原因究明の一因になっていた (ui-standards §2-11)。errors 全件＋次の一手が
    // 必ず出ることを検証する。成功経路の内容検証 (記事タイトル・本文の存在) は直前の各テストが
    // 既にカバーしている。ここでは build() を注入して失敗させる経路 (errors 返却/throw の両方) だけを補う。
    test('generator.buildがerrorsを返して失敗すると、iframeにerrors全件と次の一手が表示される (イシュー#152)', async ({ page }) => {
        const errors = await bootApp(page);
        await page.evaluate(() => window.bookshelf.openPublishPagesModal());
        await page.click('#art-new');
        await addBlock(page, 'text', 'first');
        await fillTextBlock(page, '本文');

        await page.evaluate(() => {
            window.bookshelf.publishArticleGenerator.build = () => Promise.resolve({
                files: [], articles: [], leak: [],
                errors: ['接続エラー: 長文メモを読み込めませんでした', '公開IDが未発番です: テスト記事']
            });
        });

        await openPreview(page);
        const srcdoc = await page.evaluate(() => document.getElementById('pp-preview-frame').srcdoc);
        expect(srcdoc).toContain('プレビューを生成できませんでした');
        // errors 全件が出る (result.errors[0] だけを見ない)
        expect(srcdoc).toContain('接続エラー: 長文メモを読み込めませんでした');
        expect(srcdoc).toContain('公開IDが未発番です: テスト記事');
        // 次の一手が出る (理由だけで終わらない)
        expect(srcdoc).toContain('プレビューを開き直します');
        expect(errors).toEqual([]);
    });

    test('generator.buildがerrorsを返さず(空配列)失敗しても、理由不明である事実と次の一手が表示される (イシュー#152)', async ({ page }) => {
        const errors = await bootApp(page);
        await page.evaluate(() => window.bookshelf.openPublishPagesModal());
        await page.click('#art-new');
        await addBlock(page, 'text', 'first');
        await fillTextBlock(page, '本文');

        await page.evaluate(() => {
            // 依頼文が主張していた「preview/index.html が無く errors も空」の状態を模す。
            window.bookshelf.publishArticleGenerator.build = () => Promise.resolve({
                files: [], articles: [], leak: [], errors: []
            });
        });

        await openPreview(page);
        const srcdoc = await page.evaluate(() => document.getElementById('pp-preview-frame').srcdoc);
        expect(srcdoc).toContain('プレビューを生成できませんでした');
        // 理由が空欄のまま終わらない (旧: result.errors[0] || '' で無言になっていた)
        expect(srcdoc).not.toMatch(/生成できませんでした。\s*<br>\s*<br>/);
        expect(srcdoc).toContain('原因不明');
        expect(srcdoc).toContain('プレビューを開き直します');
        expect(errors).toEqual([]);
    });

    test('generator.buildがthrowして失敗すると、iframeにエラー内容と次の一手が表示される (イシュー#152)', async ({ page }) => {
        const errors = await bootApp(page);
        await page.evaluate(() => window.bookshelf.openPublishPagesModal());
        await page.click('#art-new');
        await addBlock(page, 'text', 'first');
        await fillTextBlock(page, '本文');

        await page.evaluate(() => {
            window.bookshelf.publishArticleGenerator.build = () => Promise.reject(new Error('ネットワークタイムアウト'));
        });

        await openPreview(page);
        const srcdoc = await page.evaluate(() => document.getElementById('pp-preview-frame').srcdoc);
        expect(srcdoc).toContain('プレビューに失敗しました');
        expect(srcdoc).toContain('ネットワークタイムアウト');
        expect(srcdoc).toContain('プレビューを開き直します');
        expect(errors).toEqual([]);
    });

    test('build()が永久pendingでも、一定時間で必ずストール表示に落ちる (回帰テスト・イシュー#143)', async ({ page }) => {
        const errors = await bootApp(page);
        await page.evaluate(() => window.bookshelf.openPublishPagesModal());
        await page.click('#art-new');
        await addBlock(page, 'text', 'first');
        await fillTextBlock(page, '本文');

        await setArtPreviewStallMs(page, 200); // 実時間20秒を待たないよう短く注入
        await page.evaluate(() => {
            window.bookshelf.publishArticleGenerator.build = () => new Promise(() => {}); // 永久pending
        });

        await openPreview(page); // 公開メソッド経由 (内部関数を直接叩かない)
        await expect(page.locator('#pp-preview-stall')).toBeVisible({ timeout: 5000 });
        await expect(page.locator('#pp-preview-stall-msg')).toContainText('止まっているようです');
        await expect(page.locator('#pp-preview-retry')).toBeVisible();
        expect(errors).toEqual([]);
    });

    test('長文メモ読込が1冊あたりstallMs未満でも、多数冊の合計経過でストール検知される (回帰テスト・イシュー#153 H2)', async ({ page }) => {
        // イシュー#153で発覚した欠陥: onProgressのたびにscheduleStallがリセットされるため、
        // 個々の読込がstallMs未満で返り続ける限りビルド全体が何分かかってもストール判定されなかった。
        // 5冊×300ms(stallMs未満)=合計1500msだが、絶対経過ベースの上限(hardDeadlineMs=1000ms)で
        // 必ず検知される。差し戻し対応: hardDeadlineMsはstallMsの5倍が既定(実測に基づく)なので、
        // stallMsと同じ値では検知されない。テストからは両方を独立に短く注入する。
        const errors = await bootApp(page);
        await page.evaluate(() => {
            window.bookshelf.userData.notes = window.bookshelf.userData.notes || {};
            ['B000000001', 'B000000002', 'B000000003', 'B000000004', 'B000000005'].forEach((asin) => {
                window.bookshelf.userData.notes[asin] = { ...(window.bookshelf.userData.notes[asin] || {}), hasDetailMemo: true };
            });
        });
        await page.evaluate(() => window.bookshelf.openPublishPagesModal());
        await page.click('#art-new');
        // 本棚ブロックでは長文メモを選べない (イシュー#238) ため、複数冊分の長文メモ読込は
        // 本ブロックを冊数分並べて作る (1ブロック=1冊、旧実装は本棚ブロック+複数配置だった)。
        // X3(イシュー#528): 「本」単体ブロックの新規追加入口はシートから無くなったが、既存データ
        // (type:'book')の描画・機能は後方互換で残している。ここはその既存データを直接注入する。
        await page.evaluate(() => {
            const bs = window.bookshelf;
            const shelf = bs.bookshelfManager.getById(bs._artResolveSourceShelfId());
            const asins = (shelf && shelf.books) || [];
            bs._artDraft.blocks = asins.map((asin, i) => ({
                id: 'char-legacy-book-' + i, type: 'book', asin,
                show: { shortMemo: false, longMemo: true, rating: false }
            }));
            bs._artRenderBlocks();
            bs._artScheduleSave();
        });

        await setArtPreviewStallMs(page, 5000); // 個別検知は発火させない値 (5冊分の合計1500ms未満にはならない設計)
        await setArtPreviewHardDeadlineMs(page, 1000); // 全体上限だけ短縮 (本番はstallMsの5倍=100000)
        await page.evaluate(() => {
            // 個々の読込は300ms (stallMs=5000ms未満) で返るが、5冊分で合計1500ms > hardDeadlineMs(1000ms)
            window.bookshelf.storage.readBookMemo = () => new Promise((resolve) => setTimeout(() => resolve('# メモ'), 300));
        });

        await openPreview(page);
        // 修正前は合計1500ms待ってもストール表示が出なかった (実測済み)
        await expect(page.locator('#pp-preview-stall')).toBeVisible({ timeout: 5000 });
        expect(errors).toEqual([]);
    });

    test('長文メモ読込がハングしても、ストール表示に段階(読込中N/M)が残る (回帰テスト・イシュー#153 H3)', async ({ page }) => {
        // イシュー#153で確認: LocalFSAdapter.readTextはFile System Access APIを直に呼びタイムアウトの
        // 外にあった(ステップ2でwithTimeout保護を追加済み)。ここではより上位のstorage.readBookMemoを
        // 無限pendingにして、どの段階で止まっているかがストール表示に残ることを確認する。
        const errors = await bootApp(page);
        await page.evaluate(() => {
            window.bookshelf.userData.notes = window.bookshelf.userData.notes || {};
            window.bookshelf.userData.notes['B000000001'] = { ...(window.bookshelf.userData.notes['B000000001'] || {}), hasDetailMemo: true };
        });
        await page.evaluate(() => window.bookshelf.openPublishPagesModal());
        await page.click('#art-new');
        // 本棚ブロックでは長文メモを選べない (イシュー#238) ため本ブロックで作る。
        // X3(イシュー#528): 「本」単体ブロックの新規追加入口はシートから無くなったが、既存データ
        // (type:'book')の描画・機能は後方互換で残している。ここはその既存データを直接注入する。
        await page.evaluate(() => {
            const bs = window.bookshelf;
            bs._artDraft.blocks = [{ id: 'char-legacy-book-0', type: 'book', asin: 'B000000001', show: { shortMemo: false, longMemo: false, rating: false } }];
            bs._artRenderBlocks();
            bs._artEditBlock('char-legacy-book-0');
        });
        const longToggle = page.locator('.art-book-show-toggle[data-show-key="longMemo"]').first();
        if (!(await longToggle.getAttribute('aria-pressed')).includes('true')) await longToggle.click();

        await setArtPreviewStallMs(page, 300);
        await page.evaluate(() => {
            window.bookshelf.storage.readBookMemo = () => new Promise(() => {}); // 永久pending
        });

        await openPreview(page);
        await expect(page.locator('#pp-preview-stall')).toBeVisible({ timeout: 5000 });
        await expect(page.locator('#pp-preview-stall-msg')).toContainText('長文メモ');
        await expect(page.locator('#pp-preview-stall-msg')).toContainText('読込中');
        expect(errors).toEqual([]);
    });

    test('ストール表示から「再試行」を押すと新しい build が始まり、成功すれば結果に差し替わる', async ({ page }) => {
        const errors = await bootApp(page);
        await page.evaluate(() => window.bookshelf.openPublishPagesModal());
        await page.click('#art-new');
        await page.fill('#art-title', '再試行テスト');
        await addBlock(page, 'text', 'first');
        await fillTextBlock(page, '本文');

        await setArtPreviewStallMs(page, 200);
        await page.evaluate(() => {
            const origBuild = window.bookshelf.publishArticleGenerator.build.bind(window.bookshelf.publishArticleGenerator);
            // イシュー#536回帰: 直前の fillTextBlock (本文編集を離れる操作) が _artQueueCanvas() を
            // 起動し、80ms後に _artRenderCanvas が同じ publishArticleGenerator.build() を背景で
            // 独立に呼ぶ (プレビューのストール/再試行の仕組みとは無関係な経路)。呼び出し回数を
            // 1本のグローバルカウンタだけで「1回目=プレビューの最初の試行」と決め付けると、CI の
            // CPU競合下で背景呼び出しが先着し、永久pending枠を奪ってしまい stall が一度も表示
            // されずに落ちた(実測: run 41713163174・check-run 131376117114、いずれも#pp-preview-stall
            // が hidden のまま toBeVisible タイムアウト)。_artRunPreviewBuild は opts.onProgress を
            // 渡すが _artRenderCanvas は渡さないため、これで経路を区別し、プレビュー経路の呼び出し
            // だけ数える。opts の形が将来変わって区別できなくなった場合は、末尾の expect で検知する
            // (黙って通さない)。
            window.__previewBuildCalls = 0;
            window.bookshelf.publishArticleGenerator.build = (...args) => {
                const isPreviewPath = typeof args[1]?.onProgress === 'function';
                if (!isPreviewPath) return origBuild(...args); // 背景キャンバス再描画は素通し
                window.__previewBuildCalls++;
                return window.__previewBuildCalls === 1 ? new Promise(() => {}) : origBuild(...args); // 1回目だけ永久pending
            };
        });

        await openPreview(page);
        await expect(page.locator('#pp-preview-stall')).toBeVisible({ timeout: 5000 });
        await page.click('#pp-preview-retry');
        // イシュー#161: #pp-preview-stall が非表示になるのは _artRetryPreview 冒頭の同期処理
        // (クリック直後) で、2回目の build 完了とは無関係(CPU負荷が高い並列実行下でこの差が
        // 顕在化しフレークした実測あり)。完了判定は進捗オーバーレイ(#pp-preview-progress)の
        // hiddenを待つ(成功/失敗いずれかの結果に到達したことの正確な指標)。
        await expect(page.locator('#pp-preview-stall')).toBeHidden();
        await expect.poll(() => page.evaluate(() => document.getElementById('pp-preview-progress')?.hidden ?? true))
            .toBe(true);
        const srcdoc = await page.evaluate(() => document.getElementById('pp-preview-frame').srcdoc);
        expect(srcdoc).toContain('再試行テスト');
        expect(srcdoc).not.toContain('生成できませんでした');
        expect(srcdoc).not.toContain('プレビュー失敗');
        // プレビュー経路の build が意図どおり2回(1回目=永久pending、再試行=本物)だったことを
        // 確かめる。背景キャンバス再描画 (onProgress無し) をここに数えてしまっていないか、または
        // opts の形が変わって経路判別自体が効かなくなっていないかを、この場で検知する。
        expect(await page.evaluate(() => window.__previewBuildCalls)).toBe(2);
        expect(errors).toEqual([]);
    });

    test('長文メモ読込中は「生成中…」に進捗(N/M)が反映される', async ({ page }) => {
        const errors = await bootApp(page);
        // 長文メモ表示条件 (_hasDetail) は notes[asin].hasDetailMemo。fixture は既定で持たないため注入する。
        await page.evaluate(() => {
            window.bookshelf.userData.notes = window.bookshelf.userData.notes || {};
            window.bookshelf.userData.notes['B000000001'] = { ...(window.bookshelf.userData.notes['B000000001'] || {}), hasDetailMemo: true };
        });
        await page.evaluate(() => window.bookshelf.openPublishPagesModal());
        await page.click('#art-new');
        // 本棚ブロックでは長文メモを選べない (イシュー#238) ため本ブロックで作る。
        // X3(イシュー#528): 「本」単体ブロックの新規追加入口はシートから無くなったが、既存データ
        // (type:'book')の描画・機能は後方互換で残している。ここはその既存データを直接注入する。
        await page.evaluate(() => {
            const bs = window.bookshelf;
            bs._artDraft.blocks = [{ id: 'char-legacy-book-0', type: 'book', asin: 'B000000001', show: { shortMemo: false, longMemo: false, rating: false } }];
            bs._artRenderBlocks();
            bs._artEditBlock('char-legacy-book-0');
        });
        // 長文メモ表示をON (既定でON想定だが、明示的に押して確実にする)
        const longToggle = page.locator('.art-book-show-toggle[data-show-key="longMemo"]').first();
        if (!(await longToggle.getAttribute('aria-pressed')).includes('true')) await longToggle.click();

        await stallLongMemoRead(page);

        openPreview(page); // await しない (進捗中の途中状態を見るため)
        // イシュー#161: 進捗文言の出力先をiframe srcdoc非依存(親DOM #pp-preview-progress-msg)へ
        // 変更したため、途中状態の検証もそちらのtextContentを見る。
        await expect.poll(async () => {
            const text = await page.evaluate(() => {
                const el = document.getElementById('pp-preview-progress-msg');
                return el ? el.textContent : '';
            });
            return text;
        }, { timeout: 5000 }).toContain('長文メモ 0/1 読込中');

        await releaseLongMemoRead(page);
        // イシュー#405 step3: CI(03a64d5)でここが5000msでタイムアウトした。#405 step1の切り分けと
        // #384の再現条件(CPU0専有burner4本+CDP CPUスロットリング10倍)での反復(単独10回・ファイル全体
        // 95テスト1パス、いずれも0件失敗)で、アプリ側(生成処理・pp-preview-progressの開閉ロジック)に
        // 退行は見つからなかった(js/の該当差分も無し)。#372(article-pc-pane.spec.js)と同じCI全体並列
        // 実行下のホスト側コンテンション依存と判断し、同じ対処(timeoutを15000msへ延長)を適用した。
        // #384で「timeout延長方針(案C)は不採用」と決めたのは当時唯一の不具合がアプリのバグ(U1)だった
        // ため(timeout延長ではなくアプリ修正が正しかった)。当時はアプリ側に不具合の証拠が無い点が異なる。
        //
        // イシュー#508: #501でcharの6 project(tests/e2e/char)がCIの既定コマンドに加わり、1ジョブの
        // 並列実行時間が+2〜3分増えた(a0d90b3 約9分→52f713c以降 約11〜12分、実測はscripts/verify/
        // 508-ci-breakdown.md)。この増加後、実際のCI runで15000msのこのpollが2回(52f713c・b06fdd5)
        // タイムアウトした(同じエラー文言・同じ行)。#508のローカル再現(taskset -c 0-3・CI=1・
        // --workers=2でCIの4コア/既定workers=2条件を再現)では今回は再現しなかったが、CI実測で
        // 同一の失敗が2度(別コミットで)出ている以上、低頻度の間欠事象として扱う。#405と同じ考え方
        // (アプリ側に不具合の証拠が無い・待っている状態そのものは変えない)で、ホスト競合の増加分を
        // 吸収できるようtimeoutを30000msへ再延長する。
        await expect.poll(() => page.evaluate(() => document.getElementById('pp-preview-progress')?.hidden ?? true),
            { timeout: 30000 }).toBe(true);
        expect(errors).toEqual([]);
    });

    test('テーマ変更 (レイアウト/配色) がプレビューの data-layout/data-color に反映される', async ({ page }) => {
        const errors = await bootApp(page);
        await page.evaluate(() => window.bookshelf.openPublishPagesModal());
        await page.click('#art-new');
        await addBlock(page, 'text', 'first');
        await fillTextBlock(page, '本文');
        // イシュー#268: 見た目は編集状態のヘッダー「見た目」(#art-look-btn) → #art-look-sheet で選ぶ (押すと即反映)
        // イシュー#251: 既定(book-a-shelf-a)とは別の値を選んで切り替わることを確認する
        await page.click('#art-look-btn');
        await page.locator('#art-look-sheet [data-look-kind="layout"][data-look-id="book-c-shelf-d"]').click();
        if (!(await page.locator('#art-look-sheet [data-look-kind="color"][data-look-id="gold-dark"]').isVisible())) await page.click('#art-look-btn');
        await page.locator('#art-look-sheet [data-look-kind="color"][data-look-id="gold-dark"]').click();
        await expect.poll(async () => { const d = await getArtDraft(page); return [d.theme?.layout, d.theme?.color].join('|'); }).toContain('gold-dark');
        if (await page.locator('#art-look-sheet').isVisible()) await page.keyboard.press('Escape');
        await openPreview(page);
        // イシュー#160: _renderBlocks がブロック境界でマクロタスクへ yield するようになった
        // (メインスレッド占有中でも進捗表示がpaintされる保険実装) ため、クリック直後は
        // まだ生成中の可能性がある。完了(「生成中」の非表示)を待ってから読む。
        await expect.poll(() => page.evaluate(() => document.getElementById('pp-preview-progress')?.hidden ?? true))
            .toBe(true);
        const srcdoc = await page.evaluate(() => document.getElementById('pp-preview-frame').srcdoc);
        expect(srcdoc).toContain('data-layout="book-c-shelf-d"');
        expect(srcdoc).toContain('data-color="gold-dark"');
        expect(errors).toEqual([]);
    });

    test('PC幅⇄モバイル幅トグルが効く (docs/ui-standards.md の使い勝手を踏襲)', async ({ page }) => {
        // 戻る (スマホ戻る=履歴統合) の検証は standard-ops.spec.js 側 (390x844) で担保済み
        // (「公開管理→プレビュー: 戻るはプレビューだけ閉じ、公開管理は残る」)。ここは PC 幅トグルの見た目のみ見る。
        const errors = await bootApp(page);
        await page.evaluate(() => window.bookshelf.openPublishPagesModal());
        await page.click('#art-new');
        await addBlock(page, 'text', 'first');
        await fillTextBlock(page, '本文');
        await openPreview(page);
        await expect(page.locator('#pp-preview-modal')).toHaveClass(/show/);
        const stage = page.locator('#pp-preview-modal .pp-preview-stage');
        await expect(stage).not.toHaveClass(/pp-stage-mobile/);
        await page.click('#pp-preview-device');
        await expect(stage).toHaveClass(/pp-stage-mobile/);
        await expect(page.locator('#pp-preview-device')).toContainText('PC 幅');
        await page.click('#pp-preview-device');
        await expect(stage).not.toHaveClass(/pp-stage-mobile/);
        await expect(page.locator('#pp-preview-device')).toContainText('モバイル幅');
        expect(errors).toEqual([]);
    });
});

test.describe('記事エディタ: 公開結線 (PublishArticleGenerator.build → 公開先アダプタへ push)', () => {
    const HUB = 'https://mockhub.test';

    async function bootAppForPublish(page) {
        const errors = [];
        page.on('console', (msg) => { if (msg.type() === 'error') errors.push(msg.text()); });
        page.on('pageerror', (err) => errors.push(String(err)));

        const hubCaptured = { files: null, deleteMissing: null, index: null };
        await page.route(`${HUB}/**`, async (route) => {
            const url = route.request().url();
            if (url.includes('/publish') && route.request().method() === 'POST') {
                const body = route.request().postDataJSON();
                hubCaptured.files = body.files;
                hubCaptured.deleteMissing = body.deleteMissing;
                hubCaptured.index = body.index;
                return route.fulfill({ json: { ok: true, siteUrl: `${HUB}/public/sid/` } });
            }
            if (url.includes('/usage')) {
                return route.fulfill({ json: { plan: 'free', usedBytes: 0, quotaBytes: 100 * 1048576 } });
            }
            // 閲覧数の口 (イシュー#914・公開の記事一覧を開くと読む)。本物の hub には在る＝空の数を返す
            if (url.includes('/community/me/article-stats')) {
                return route.fulfill({ json: { articles: [] } });
            }
            return route.fulfill({ status: 404, json: {} });
        });

        await page.addInitScript(([userData, library, hub]) => {
            localStorage.setItem('virtualBookshelf_userData', userData);
            localStorage.setItem('virtualBookshelf_library', library);
            // method は local のまま (adapter 差し替えのタイミング問題を避ける)。
            // 公開先だけハブに向け、_isSyncReady() をテスト側でモックして「保存先未設定」ガードを通す。
            // username は設定済みにしておく (S6・ADR-076: 未設定だと公開ボタンがブロックされる。
            // その挙動自体は tests/e2e/username-publish-gate.spec.js が別途検証する)。
            localStorage.setItem('bookshelf_sync', JSON.stringify({
                method: 'local',
                hub: {
                    key: 'hk_test', apiBase: hub, email: 'test@example.com', plan: 'free',
                    publicBase: `${hub}/public/sid/`, siteId: 'sid',
                    username: 'hahero', bookshelfBase: 'https://bookshelf.asayake.org/hahero/'
                },
                publish: { target: 'hub' }
            }));
        }, [fixtureUserData, fixtureLibrary, HUB]);
        await page.goto('index.html');
        await page.waitForFunction(() => window.bookshelf && window.bookshelf.userData);
        await page.evaluate(() => { window.HubAuth.renderSignInButton = () => {}; });
        await page.evaluate(([library, notes]) => {
            const mem = new Map();
            // export() は state を渡さず app.storage.loadAll() を使う実経路なので、蔵書データも仕込む
            // (notes.json も渡さないと build() 側の評価/短文メモが読めず、localStorage の userData とは
            // 別経路のため揃わない・イシュー#135 で星の生成HTML検証時に判明)。
            mem.set('private/library.json', library);
            mem.set('private/bookshelves.json', { bookshelves: [{ internalId: 'fixall001', slug: 'all', name: 'すべて', isSpecial: true }] });
            mem.set('private/bookshelves/all.json', { books: library.books.map(b => b.asin) });
            mem.set('private/notes.json', { notes });
            const adapter = window.bookshelf.storage.adapter;
            adapter.readJSON = async (path) => (mem.has(path) ? JSON.parse(JSON.stringify(mem.get(path))) : null);
            adapter.writeJSON = async (path, data) => { mem.set(path, JSON.parse(JSON.stringify(data))); };
            window.bookshelf.flushSync = async () => {};
        }, [JSON.parse(fixtureLibrary), JSON.parse(fixtureUserData).notes]);
        await mockSyncReady(page, true);
        // 本棚全体 (userData) のバックグラウンド同期は LocalFSAdapter 未接続 (dirHandle なし) の
        // ため、_isSyncReady() の偽装だけでは記事保存を繰り返すうちに debounce タイマーが発火して
        // 無関係な同期エラーが console.error に混入する (公開テストとは別経路)。ここで止める。
        await stubScheduleSync(page);
        return { errors, hubCaptured };
    }

    // イシュー#150: 409 リトライ後も競合が続き lastBuiltAt 記録だけ失敗しても、公開自体 (push) は
    // 成功しているため「失敗」と表示してはいけない (ui-standards §2-11)。GitHubConflictError を
    // 模した update() 差し替えで「リトライ後も409」を再現し、成功 toast への集約を検証する。
    test('公開成功後にlastBuiltAt記録が409で失敗しても、公開成功toastが表示されエラーtoastは出ない (イシュー#150)', async ({ page }) => {
        const { errors, hubCaptured } = await bootAppForPublish(page);
        await page.evaluate(() => {
            const store = window.bookshelf.publishArticleStore;
            const orig = store.update.bind(store);
            // published/title 等の通常の patch は素通しし、lastBuiltAt を含む patch だけ
            // 「409 リトライ後も競合」(GitHubConflictError) を模して失敗させる。
            store.update = async (id, patch, opts) => {
                if (patch && Object.prototype.hasOwnProperty.call(patch, 'lastBuiltAt')) {
                    const e = new Error('sha conflict on private/publish/articles.json');
                    e.name = 'GitHubConflictError';
                    throw e;
                }
                return orig(id, patch, opts);
            };
        });
        await page.evaluate(() => window.bookshelf.openPublishPagesModal());
        await page.click('#art-new');
        await page.fill('#art-title', 'lastBuiltAt失敗テスト');
        await addBlock(page, 'text', 'first');
        await fillTextBlock(page, '本文');
        await flushArtSaveAndRemote(page);
        await expect(page.locator('#art-save-status')).toHaveText(/^(保存しました|✓ 保存済み \d{1,2}:\d{2})$/, { timeout: 3000 }); // #771 ④

        await publishViaPanel(page);
        await expect(page.locator('.cfm-box')).toBeVisible();
        await page.click('.cfm-ok');

        await expect.poll(() => hubCaptured.files).not.toBeNull();
        // 公開 push (hubCaptured.files) は成功している = 公開自体は成功。
        // 成功 toast が表示され、lastBuiltAt 失敗はその中に付記される。
        const successToast = page.locator('.toast-success');
        await expect(successToast).toBeVisible();
        await expect(successToast).toContainText('を公開しました');
        await expect(successToast).toContainText('公開日時を記録できませんでした');
        // 「保存できませんでした」等の独立したエラー toast は出ない (公開成功の表示を上書きしない)。
        await expect(page.locator('.toast-error')).toHaveCount(0);
        // console.error 自体は残る (イシュー#104: 握り潰しで真因が追えなくなるのを防ぐ方針は維持。
        // #150 で bookshelf.js 側の重複 update を削除し exporter.js 側の1回だけに一本化したため、
        // 出力元のメッセージも exporter.js のものになる)。
        expect(errors.some(e => e.includes('記事のlastBuiltAt更新に失敗'))).toBe(true);
    });

    test('「公開する」→同意→push まで通る。生成HTMLに記事タイトル・本の内容が反映される', async ({ page }) => {
        const { errors, hubCaptured } = await bootAppForPublish(page);
        await page.evaluate(() => window.bookshelf.openPublishPagesModal());
        await page.click('#art-new');
        await page.fill('#art-title', 'わたしを構成する10冊');
        await addBlock(page, 'text', 'first');
        await fillTextBlock(page, '## はじめに\n\n本文サンプル。');
        await addBlock(page, 'shelf', 'last');
        await page.locator('#art-drawer-list .art-drawer-item').first().click();
        // イシュー#770 (#759-1): PC でも引き出しは真ん中のシート＝本棚ブロックで開いたままの幕を閉じてから次を押す
        await closeArtSheet(page);
        await flushArtSaveAndRemote(page);
        await expect(page.locator('#art-save-status')).toHaveText(/^(保存しました|✓ 保存済み \d{1,2}:\d{2})$/, { timeout: 3000 }); // #771 ④

        await publishViaPanel(page);
        // 無料プラン (ハブ) は初回公開時に同意ダイアログが挟まる
        await expect(page.locator('.cfm-box')).toBeVisible();
        await page.click('.cfm-ok');

        await expect.poll(() => hubCaptured.files).not.toBeNull();
        const paths = hubCaptured.files.map(f => f.path);
        expect(paths).toContain('index.html');
        expect(paths.some(p => p.endsWith('/index.html') && p !== 'index.html')).toBe(true);
        const articleHtml = hubCaptured.files.find(f => f.path !== 'index.html').content;
        expect(articleHtml).toContain('わたしを構成する10冊');
        expect(articleHtml).toContain('はじめに');
        expect(articleHtml).toContain('フィクスチャの本 1');
        expect(hubCaptured.deleteMissing).toBe(true);

        // published 状態・lastBuiltAt・「公開を取り消す」ボタンが反映される
        const id = await getArtEditingId(page);
        const readArticle = () => page.evaluate((id) => window.bookshelf.publishArticleStore.get(id), id);
        // lastBuiltAt 更新はエラーを握り潰す実装 (js/exporter.js) のため、失敗時は errors 側に
        // console.error が残る (イシュー#104)。ここで一緒に出して真因を一発で追えるようにする。
        // commitBatch 完了 (hubCaptured.files が埋まる) の後に非同期で更新されるため、1回読みだと
        // 更新完了前を読む窓がある (イシュー#139) → poll で読み直す。
        await expect.poll(async () => (await readArticle()).lastBuiltAt, {
            message: `lastBuiltAt is falsy. console errors: ${JSON.stringify(errors)}`
        }).toBeTruthy();
        const article = await readArticle();
        expect(article.published).toBe(true);
        await expect(page.locator('#art-unpublish')).not.toHaveAttribute('hidden', ''); // ⋯ メニュー内の項目として出ている
        expect(errors).toEqual([]);
    });

    // S5 (ADR-098): OGP 画像 (og.png) を実ブラウザの Canvas で自前生成し、公開経路 (hub /publish) へ base64 で載せる。
    // 公開経路 (openPublishPagesModal → 公開ボタン → 同意 → exporter.export → HubStorageAdapter.publishSite) を通して確認する。
    async function readPngInfo(page, base64) {
        // 実ブラウザで PNG を復号して寸法を測る (IHDR を読むだけでなく、実際に画像として読み込めることも確認する)
        return page.evaluate(async (b64) => {
            const bin = atob(b64);
            const bytes = new Uint8Array(bin.length);
            for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
            const sig = Array.from(bytes.slice(0, 8));
            const dv = new DataView(bytes.buffer);
            const bmp = await createImageBitmap(new Blob([bytes], { type: 'image/png' }));
            return { size: bytes.length, sig, ihdrW: dv.getUint32(16), ihdrH: dv.getUint32(20), bmpW: bmp.width, bmpH: bmp.height };
        }, base64);
    }

    test('公開すると og.png (PNG・1200x630・200KB以下) が base64 で publish 経路に載り、記事の OGP メタがその画像を指す (S5・ADR-098)', async ({ page }) => {
        const { errors, hubCaptured } = await bootAppForPublish(page);
        await page.evaluate(() => window.bookshelf.openPublishPagesModal());
        await page.click('#art-new');
        await page.fill('#art-title', 'わたしを構成する10冊');
        await addBlock(page, 'text', 'first');
        await fillTextBlock(page, '## はじめに\n\n本文サンプル。');
        await flushArtSaveAndRemote(page);
        await expect(page.locator('#art-save-status')).toHaveText(/^(保存しました|✓ 保存済み \d{1,2}:\d{2})$/, { timeout: 3000 }); // #771 ④
        await publishViaPanel(page);
        await expect(page.locator('.cfm-box')).toBeVisible();
        await page.click('.cfm-ok');
        await expect.poll(() => hubCaptured.files).not.toBeNull();

        const og = hubCaptured.files.find(f => f.path.endsWith('/og.png'));
        expect(og, `files: ${JSON.stringify(hubCaptured.files.map(f => f.path))}`).toBeTruthy();
        expect(og.encoding).toBe('base64');
        const info = await readPngInfo(page, og.content);
        expect(info.sig).toEqual([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
        expect([info.ihdrW, info.ihdrH, info.bmpW, info.bmpH]).toEqual([1200, 630, 1200, 630]);
        expect(info.size).toBeLessThanOrEqual(200 * 1024);
        console.log(`[og.png 実測] ${info.size} bytes`);

        const publicId = og.path.split('/')[0];
        const html = hubCaptured.files.find(f => f.path === `${publicId}/index.html`).content;
        expect(html).toMatch(/<meta property="og:image" content="https:\/\/bookshelf\.asayake\.org\/hahero\/[^/]+\/og\.png\?v=[0-9a-z]+">/);
        expect(html).toContain('<meta property="og:image:width" content="1200">');
        expect(html).toContain('<meta name="twitter:card" content="summary_large_image">');
        expect(html).toContain('<meta property="og:description" content="はじめに 本文サンプル。">');
        expect(html).not.toMatch(/og:image" content="[^"]*media-amazon/);   // Amazon の表紙は og:image に使わない
        expect(errors).toEqual([]);

        // 公開後に ogHash が記事に保存される (同じ入力の再公開で GitHub 公開の再アップロードを省くため)
        const id = await getArtEditingId(page);
        await expect.poll(async () => (await page.evaluate((id) => window.bookshelf.publishArticleStore.get(id), id)).ogHash).toBeTruthy();
    });

    test('公開すると og.png は端末の絵の控え (PublishOgpCache) の PNG と同じ中身で、記事の ogHash は控えの hash と同じ (イシュー#785)', async ({ page }) => {
        const { errors, hubCaptured } = await bootAppForPublish(page);
        await page.evaluate(() => window.bookshelf.openPublishPagesModal());
        await page.click('#art-new');
        await page.fill('#art-title', '控えの絵を使う記事');
        await addBlock(page, 'text', 'first');
        await fillTextBlock(page, '本文。');
        await flushArtSaveAndRemote(page);
        await expect(page.locator('#art-save-status')).toHaveText(/^(保存しました|✓ 保存済み \d{1,2}:\d{2})$/, { timeout: 3000 });
        await publishViaPanel(page);
        await expect(page.locator('.cfm-box')).toBeVisible();
        await page.click('.cfm-ok');
        await expect.poll(() => hubCaptured.files).not.toBeNull();
        const og = hubCaptured.files.find(f => f.path.endsWith('/og.png'));
        expect(og).toBeTruthy();
        const id = await getArtEditingId(page);
        await expect.poll(async () => (await page.evaluate((id) => window.bookshelf.publishArticleStore.get(id), id)).ogHash).toBeTruthy();
        // 保存先 (hub /publish の模擬) に届いた og.png と、端末の控えの PNG を base64 で比べる
        const c = await page.evaluate(async (id) => {
            const v = await window.PublishOgpCache.shared().get(id);
            if (!v) return null;
            const buf = v.png instanceof Blob ? await v.png.arrayBuffer() : v.png;
            const bytes = new Uint8Array(buf);
            let bin = '';
            for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
            return { hash: v.hash, b64: btoa(bin), ogHash: window.bookshelf.publishArticleStore.get(id).ogHash };
        }, id);
        expect(c).not.toBeNull();
        expect(og.content).toBe(c.b64);
        expect(c.ogHash).toBe(c.hash);
        expect(errors).toEqual([]);
    });

    test('モバイル相当 (390x844) の環境でも og.png を生成でき、1200x630 の PNG になる (S5・端末依存のフォント/Canvas)', async ({ page }) => {
        await page.setViewportSize({ width: 390, height: 844 });
        const { hubCaptured } = await bootAppForPublish(page);
        const r = await page.evaluate(async () => {
            const b = window.bookshelf;
            const a = await b.publishArticleStore.create({ title: 'モバイルで生成する長めのタイトル 〜OGP画像の折り返しと省略を確かめる〜', tags: ['エッセイ', '漫画', 'kindle'], published: true, theme: { layout: 'book-a-shelf-a', color: 'aqua-white' } });
            await b.publishArticleStore.ensurePublicId(a.id);
            const res = await b.exporter.export();
            return { published: res.published };
        });
        expect(r.published).toBe(1);
        const og = hubCaptured.files.find(f => f.path.endsWith('/og.png'));
        expect(og).toBeTruthy();
        const info = await readPngInfo(page, og.content);
        expect([info.ihdrW, info.ihdrH]).toEqual([1200, 630]);
        expect(info.size).toBeLessThanOrEqual(200 * 1024);
        console.log(`[og.png 実測 390px] ${info.size} bytes`);
    });

    // イシュー#152: 公開後の案内 URL がサイトのトップ (siteUrl そのもの) を指しており、公開した
    // 記事へ直接飛べなかった。記事個別の URL (<siteUrl>/<publicId>/) を案内することを検証する。
    test('公開成功後のtoastには記事個別のURL(<siteUrl>/<publicId>/)が案内される。サイトのトップではない (イシュー#152)', async ({ page }) => {
        const { errors, hubCaptured } = await bootAppForPublish(page);
        await page.evaluate(() => window.bookshelf.openPublishPagesModal());
        await page.click('#art-new');
        await page.fill('#art-title', 'URL案内テスト');
        await addBlock(page, 'text', 'first');
        await fillTextBlock(page, '本文');
        await flushArtSaveAndRemote(page);
        await expect(page.locator('#art-save-status')).toHaveText(/^(保存しました|✓ 保存済み \d{1,2}:\d{2})$/, { timeout: 3000 }); // #771 ④

        await publishViaPanel(page);
        await expect(page.locator('.cfm-box')).toBeVisible();
        await page.click('.cfm-ok');

        await expect.poll(() => hubCaptured.files).not.toBeNull();
        const id = await getArtEditingId(page);
        const article = await page.evaluate((id) => window.bookshelf.publishArticleStore.get(id), id);
        expect(article.publicId).toBeTruthy();

        const successToast = page.locator('.toast-success');
        await expect(successToast).toBeVisible();
        const toastText = await successToast.textContent();
        expect(toastText).toContain(`公開 URL: ${HUB}/public/sid/${article.publicId}/`);
        // サイトのトップ単体 (末尾が publicId ではない) を案内していないことも確認する。
        expect(toastText).not.toMatch(/公開 URL: [^\n]*\/sid\/\s*$/m);
        // イシュー#230: 公開パネルに公開後の URL を表示し、コピーできる (URL の入力欄は無い)
        const url = `${HUB}/public/sid/${article.publicId}/`;
        await expect(page.locator('#art-pub-done')).toBeVisible();
        await expect(page.locator('#art-pub-url')).toHaveText(url);
        await expect(page.locator('#art-publish-modal input[type="text"]:not(#art-tag-input)')).toHaveCount(0); // #784: #art-tag-input は '0' の形でだけ出る (新しい形では隠れた欄)
        await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
        await page.click('#art-pub-copy');
        await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe(url);
        expect(errors).toEqual([]);
    });

    test('公開中記事の一括更新: 1件だけならその記事URL、複数件ならサイトのトップ+件数を案内する (イシュー#152)', async ({ page }) => {
        // イシュー#795: 新しい形では［一括更新］を出さない＝前の形 (切り替え artBulkAll='0') で動く保証として残す
        await page.addInitScript(() => localStorage.setItem('bookshelf.flag.artBulkAll', '0'));
        const { errors, hubCaptured } = await bootAppForPublish(page);
        await page.evaluate(() => window.bookshelf.openPublishPagesModal());

        // 1本目を作成・公開 (この時点では公開中記事は1件)
        await page.click('#art-new');
        await page.fill('#art-title', '一括更新テスト1');
        await addBlock(page, 'text', 'first');
        await fillTextBlock(page, '本文1');
        await flushArtSaveAndRemote(page);
        await expect(page.locator('#art-save-status')).toHaveText(/^(保存しました|✓ 保存済み \d{1,2}:\d{2})$/, { timeout: 3000 }); // #771 ④
        await publishViaPanel(page);
        await expect(page.locator('.cfm-box')).toBeVisible();
        await page.click('.cfm-ok');
        await expect.poll(() => hubCaptured.files).not.toBeNull();
        const id1 = await getArtEditingId(page);
        const article1 = await page.evaluate((id) => window.bookshelf.publishArticleStore.get(id), id1);

        // 一覧に戻り、公開中1件のみで一括更新 → その記事の個別URLを案内する
        await page.evaluate(() => window.bookshelf.openPublishPagesModal());
        await expect(page.locator('#art-list-view')).toBeVisible();
        hubCaptured.files = null;
        await closePublishPanelIfOpen(page);
        await page.click('#art-republish-all');
        await expect.poll(() => hubCaptured.files).not.toBeNull();
        // イシュー#515: CIの遅い環境では、直前の記事公開toastがまだDOMに残っている間に
        // `.last()`を1回読むと、古いtoastを一括更新のtoastと取り違える(実測・CI 0667131)。
        // 文言(「公開中の」)で絞り込んだlocatorをtoBeVisible()で待ち、現れたものを読む
        // (順番に頼らず、現れるべきtoastが現れたことを確かめてから読む)。
        const republishToast1 = page.locator('.toast-success', { hasText: '公開中の' });
        await expect(republishToast1.last()).toBeVisible();
        let toastText = await republishToast1.last().textContent();
        expect(toastText).toContain(`公開 URL: ${HUB}/public/sid/${article1.publicId}/`);

        // 2本目を作成・公開 (これで公開中記事が2件になる)
        await page.click('#art-new');
        await page.fill('#art-title', '一括更新テスト2');
        await addBlock(page, 'text', 'first');
        await fillTextBlock(page, '本文2');
        await flushArtSaveAndRemote(page);
        await expect(page.locator('#art-save-status')).toHaveText(/^(保存しました|✓ 保存済み \d{1,2}:\d{2})$/, { timeout: 3000 }); // #771 ④
        hubCaptured.files = null;
        await publishViaPanel(page);
        await expect.poll(() => hubCaptured.files).not.toBeNull();

        // 一覧に戻り、公開中2件で一括更新 → 個別記事に決められないためサイトのトップ+件数を案内する
        await page.evaluate(() => window.bookshelf.openPublishPagesModal());
        await expect(page.locator('#art-list-view')).toBeVisible();
        hubCaptured.files = null;
        await closePublishPanelIfOpen(page);
        await page.click('#art-republish-all');
        await expect.poll(() => hubCaptured.files).not.toBeNull();
        // イシュー#515: 同上。直前の記事2単体公開toastが残っている間に`.last()`を1回読んで
        // 取り違えていた(CI実測の失敗そのもの)。文言で絞り込んで待つ形にそろえる。
        const republishToast2 = page.locator('.toast-success', { hasText: '公開中の' });
        await expect(republishToast2.last()).toBeVisible();
        toastText = await republishToast2.last().textContent();
        expect(toastText).toContain('公開中の 2 記事を更新しました');
        expect(toastText).toContain(`公開 URL: ${HUB}/public/sid/`);
        expect(toastText).not.toContain(`公開 URL: ${HUB}/public/sid/${article1.publicId}/`);
        expect(errors).toEqual([]);
    });

    // 回帰テスト (イシュー#515): CIの遅い環境では、直前の記事単体公開のtoastがまだDOMに
    // 残っている間に一括更新のtoastを`.last()`で1回読むと、古いtoastを取り違える
    // (CI実機 0667131で再現)。/publishの応答をわざと遅らせて同じ窓を作り、上の
    // 本体テストの読み方(文言で絞り込んで待つ)がこの窓でも正しく動くことを固定する。
    test('公開中記事の一括更新: hubの応答が遅れても直前のtoastを取り違えない (イシュー#515回帰)', async ({ page }) => {
        // イシュー#795: 新しい形では［一括更新］を出さない＝前の形 (切り替え artBulkAll='0') で動く保証として残す
        await page.addInitScript(() => localStorage.setItem('bookshelf.flag.artBulkAll', '0'));
        const { errors, hubCaptured } = await bootAppForPublish(page);
        await page.evaluate(() => window.bookshelf.openPublishPagesModal());

        await page.click('#art-new');
        await page.fill('#art-title', '515回帰テスト1');
        await addBlock(page, 'text', 'first');
        await fillTextBlock(page, '本文1');
        await flushArtSaveAndRemote(page);
        await expect(page.locator('#art-save-status')).toHaveText(/^(保存しました|✓ 保存済み \d{1,2}:\d{2})$/, { timeout: 3000 }); // #771 ④
        await publishViaPanel(page);
        await expect(page.locator('.cfm-box')).toBeVisible();
        await page.click('.cfm-ok');
        await expect.poll(() => hubCaptured.files).not.toBeNull();

        // 一覧に戻ってから2本目を作る(公開パネルが開いたままだと#art-newが見えない)
        await page.evaluate(() => window.bookshelf.openPublishPagesModal());
        await expect(page.locator('#art-list-view')).toBeVisible();
        await closePublishPanelIfOpen(page);
        await page.click('#art-new');
        await page.fill('#art-title', '515回帰テスト2');
        await addBlock(page, 'text', 'first');
        await fillTextBlock(page, '本文2');
        await flushArtSaveAndRemote(page);
        await expect(page.locator('#art-save-status')).toHaveText(/^(保存しました|✓ 保存済み \d{1,2}:\d{2})$/, { timeout: 3000 }); // #771 ④
        hubCaptured.files = null;
        await publishViaPanel(page);
        await expect.poll(() => hubCaptured.files).not.toBeNull();
        // 記事2単体公開のtoast(「『515回帰テスト2』を公開しました」)がDOMに残っている間に、
        // 一括更新のhub応答だけを1秒遅らせる(CIの遅さを模す)。
        await page.evaluate(() => window.bookshelf.openPublishPagesModal());
        await expect(page.locator('#art-list-view')).toBeVisible();
        hubCaptured.files = null;
        await closePublishPanelIfOpen(page);
        await page.route(`${HUB}/**`, async (route) => {
            const url = route.request().url();
            if (url.includes('/publish') && route.request().method() === 'POST') {
                const body = route.request().postDataJSON();
                hubCaptured.files = body.files;
                hubCaptured.deleteMissing = body.deleteMissing;
                hubCaptured.index = body.index;
                await new Promise((r) => setTimeout(r, 1000));
                return route.fulfill({ json: { ok: true, siteUrl: `${HUB}/public/sid/` } });
            }
            return route.fallback();
        });
        await page.click('#art-republish-all');
        await expect.poll(() => hubCaptured.files).not.toBeNull();
        expect(hubCaptured.files.length).toBe(5); // 記事2件分(index.html+og.pngが2組)+サイトのindex.html
        const republishToast = page.locator('.toast-success', { hasText: '公開中の' });
        await expect(republishToast.last()).toBeVisible();
        const toastText2 = await republishToast.last().textContent();
        expect(toastText2).toContain('公開中の 2 記事を更新しました');
        expect(errors).toEqual([]);
    });

    test('星(評価)トグルをオンにすると生成HTMLに★★★☆☆とaria-labelが含まれる (イシュー#135)', async ({ page }) => {
        const { errors, hubCaptured } = await bootAppForPublish(page);
        await page.evaluate(() => window.bookshelf.openPublishPagesModal());
        await page.click('#art-new');
        await page.fill('#art-title', '評価つき記事');
        await addBlock(page, 'shelf', 'first');
        await page.locator('#art-drawer-list .art-drawer-item').first().click(); // B000000001 (rating:5)
        // イシュー#770 (#759-1): PC でも引き出しは真ん中のシート＝本棚ブロックで開いたままの幕を閉じてから次を押す
        await closeArtSheet(page);

        await page.locator('.art-item-show-toggle[data-show-key="rating"]').first().click();
        await flushArtSaveAndRemote(page);
        await expect(page.locator('#art-save-status')).toHaveText(/^(保存しました|✓ 保存済み \d{1,2}:\d{2})$/, { timeout: 3000 }); // #771 ④

        await publishViaPanel(page);
        await expect(page.locator('.cfm-box')).toBeVisible();
        await page.click('.cfm-ok');

        await expect.poll(() => hubCaptured.files).not.toBeNull();
        const articleHtml = hubCaptured.files.find(f => f.path !== 'index.html').content;
        expect(articleHtml).toContain('class="bk-rating"');
        expect(articleHtml).toContain('aria-label="評価 5/5"');
        expect(errors).toEqual([]);
    });

    test('[今の道] 公開を取り消すと published=false になり再度 push される (削除同期)', async ({ page }) => {
        const { errors, hubCaptured } = await bootAppForPublish(page);
        await page.evaluate(() => window.bookshelf.openPublishPagesModal());
        await page.click('#art-new');
        await page.fill('#art-title', '取り消しテスト');
        await addBlock(page, 'text', 'first');
        await fillTextBlock(page, '本文');
        await flushArtSaveAndRemote(page);
        await expect(page.locator('#art-save-status')).toHaveText(/^(保存しました|✓ 保存済み \d{1,2}:\d{2})$/, { timeout: 3000 }); // #771 ④

        await publishViaPanel(page);
        await page.click('.cfm-ok');
        await expect.poll(() => hubCaptured.files).not.toBeNull();
        hubCaptured.files = null;

        await closePublishPanelIfOpen(page);
        await page.click('#art-more-btn');
        await page.click('#art-unpublish');
        await page.click('.cfm-ok'); // 「公開を取り消す」確認 (danger ボタン)
        await expect.poll(() => hubCaptured.files).not.toBeNull();
        // published=false の記事は build に渡らないため、index.html だけが再 push される
        expect(hubCaptured.files.map(f => f.path)).toEqual(['index.html']);

        const id = await getArtEditingId(page);
        const article = await page.evaluate((id) => window.bookshelf.publishArticleStore.get(id), id);
        expect(article.published).toBe(false);
        await expect(page.locator('#art-unpublish')).toHaveAttribute('hidden', '');
        expect(errors).toEqual([]);
    });

    test('索引 (ADR-099): ハブ公開の /publish には記事メタ (publicId・タイトル) が index として同送される', async ({ page }) => {
        const { errors, hubCaptured } = await bootAppForPublish(page);
        await page.evaluate(() => window.bookshelf.openPublishPagesModal());
        await page.click('#art-new');
        await page.fill('#art-title', '索引テスト記事');
        await addBlock(page, 'text', 'first');
        await fillTextBlock(page, '本文');
        await flushArtSaveAndRemote(page);
        await expect(page.locator('#art-save-status')).toHaveText(/^(保存しました|✓ 保存済み \d{1,2}:\d{2})$/, { timeout: 3000 }); // #771 ④
        await publishViaPanel(page);
        await page.click('.cfm-ok');
        await expect.poll(() => hubCaptured.index).not.toBeNull();
        expect(hubCaptured.index).toHaveLength(1);
        expect(hubCaptured.index[0].title).toBe('索引テスト記事');
        expect(hubCaptured.index[0].publicId).toMatch(/^[0-9A-Za-z]{10}$/);
        // index の publicId は files に置いた記事 (<publicId>/index.html) と一致する
        expect(hubCaptured.files.map(f => f.path)).toContain(`${hubCaptured.index[0].publicId}/index.html`);
        expect(errors).toEqual([]);
    });

    test('[今の道] ハブ公開中の記事を削除すると、公開取り消しの再 push (index 空) を経てから記事が削除される', async ({ page }) => {
        const { errors, hubCaptured } = await bootAppForPublish(page);
        await page.evaluate(() => window.bookshelf.openPublishPagesModal());
        await page.click('#art-new');
        await page.fill('#art-title', '削除連動テスト');
        await addBlock(page, 'text', 'first');
        await fillTextBlock(page, '本文');
        await flushArtSaveAndRemote(page);
        await expect(page.locator('#art-save-status')).toHaveText(/^(保存しました|✓ 保存済み \d{1,2}:\d{2})$/, { timeout: 3000 }); // #771 ④
        await publishViaPanel(page);
        await page.click('.cfm-ok');
        await expect.poll(() => hubCaptured.files).not.toBeNull();
        hubCaptured.files = null; hubCaptured.index = null;

        await closePublishPanelIfOpen(page);
        await page.click('#art-more-btn'); // イシュー#230: 削除・公開の取消は ⋯ メニューの中
        await page.click('#art-del');
        await expect(page.locator('.cfm-box')).toContainText('公開サイトから取り下げます');   // 確認文言で連動を知らせる
        await page.click('.cfm-ok');
        // 公開を取り消した再 push (記事が files/index から外れる = サーバが R2 と索引から消す) → 記事が一覧から消える
        await expect.poll(() => hubCaptured.files).not.toBeNull();
        expect(hubCaptured.files.map(f => f.path)).toEqual(['index.html']);
        expect(hubCaptured.index).toEqual([]);
        await expect(page.locator('#art-list-view')).toBeVisible();
        await expect(page.locator('#art-list')).not.toContainText('削除連動テスト');
        expect(errors).toEqual([]);
    });

    test('一覧の「公開」ボタンからも公開でき、一覧に公開中バッジが反映される', async ({ page }) => {
        const { errors, hubCaptured } = await bootAppForPublish(page);
        await page.evaluate(() => window.bookshelf.openPublishPagesModal());
        await page.click('#art-new');
        await page.fill('#art-title', '一覧から公開');
        await addBlock(page, 'text', 'first');
        await fillTextBlock(page, '本文');
        await flushArtSaveAndRemote(page);
        await expect(page.locator('#art-save-status')).toHaveText(/^(保存しました|✓ 保存済み \d{1,2}:\d{2})$/, { timeout: 3000 }); // #771 ④

        await closePublishPanelIfOpen(page);
        await goBack(page);
        await expect(page.locator('#art-list-view')).toBeVisible();
        await clickArtRowAct(page.locator('#art-list .pp-row').first(), 'publish');
        await page.click('.cfm-ok');
        await expect.poll(() => hubCaptured.files).not.toBeNull();

        await expect(page.locator('.pp-row .pp-status-on')).toBeVisible();
        expect(errors).toEqual([]);
    });

    // イシュー#154: 記事一覧の公開URL表示 (_artPageUrl) が旧形式 (hub.publicBase + slug) のまま
    // だった。username 設定済み (bookshelfBase あり) なら新形式 (bookshelfBase + publicId) を、
    // 末尾は記事タイトル由来の slug ではなく publicId を出すことを検証する。
    test('記事一覧のURL表示は新形式(bookshelfBase+publicId)で、記事タイトル由来のslugは出ない (イシュー#154)', async ({ page }) => {
        const { errors, hubCaptured } = await bootAppForPublish(page);
        await page.evaluate(() => window.bookshelf.openPublishPagesModal());
        await page.click('#art-new');
        await page.fill('#art-title', '無題の記事');
        await addBlock(page, 'text', 'first');
        await fillTextBlock(page, '本文');
        await flushArtSaveAndRemote(page);
        await expect(page.locator('#art-save-status')).toHaveText(/^(保存しました|✓ 保存済み \d{1,2}:\d{2})$/, { timeout: 3000 }); // #771 ④

        await publishViaPanel(page);
        await expect(page.locator('.cfm-box')).toBeVisible();
        await page.click('.cfm-ok');
        await expect.poll(() => hubCaptured.files).not.toBeNull();

        const id = await getArtEditingId(page);
        const article = await page.evaluate((id) => window.bookshelf.publishArticleStore.get(id), id);
        expect(article.publicId).toBeTruthy();

        await closePublishPanelIfOpen(page);
        await goBack(page);
        await expect(page.locator('#art-list-view')).toBeVisible();
        // #785: 格子のカードでは URL は ⋯ の「公開ページを開く」の href で見る
        const urlLink = (await artRowUrlLink(page.locator('#art-list .pp-row').first())).first();
        await expect(urlLink).toHaveAttribute('href', `https://bookshelf.asayake.org/hahero/${article.publicId}/`);
        // 記事タイトル (「無題の記事」) がそのまま URL パス断片に出ていないこと (旧 slug 実装の再発防止)
        expect(await urlLink.getAttribute('href')).not.toContain('無題の記事');
        expect(errors).toEqual([]);
    });

    // イシュー#442 (旧#345 C案から変更): 記事カードのリンクは記事URL(.pp-row-url)の1本のみにし、
    // 「自分のハブ本棚トップ」へは記事カードではなく公開パネル(art-pub-target内)から辿る形に統合する(07項目3)。
    test('公開先がハブの記事は、記事カードのリンクは記事URL1本のみ・公開パネルに「ハブで見る」行が出て本棚トップ(publicId無し)を指す (イシュー#442)', async ({ page }) => {
        const { errors, hubCaptured } = await bootAppForPublish(page);
        await page.evaluate(() => window.bookshelf.openPublishPagesModal());
        await page.click('#art-new');
        await page.fill('#art-title', 'ハブ導線確認');
        await addBlock(page, 'text', 'first');
        await fillTextBlock(page, '本文');
        await flushArtSaveAndRemote(page);
        await expect(page.locator('#art-save-status')).toHaveText(/^(保存しました|✓ 保存済み \d{1,2}:\d{2})$/, { timeout: 3000 }); // #771 ④

        await publishViaPanel(page);
        await expect(page.locator('.cfm-box')).toBeVisible();
        await page.click('.cfm-ok');
        await expect.poll(() => hubCaptured.files).not.toBeNull();

        // 公開パネルを開き直す(公開直後の描画と同じ状態) → art-pub-target内に「ハブで見る」行
        // (publishViaPanel後、パネルは開いたまま=#art-publish-headerがモーダルに覆われてクリック
        // できない。再描画のみの内部呼び出しに留める。(c))
        await openArtPublishPanelReopen(page);
        const hubLink = page.locator('#art-pub-target .art-pub-hub-link');
        await expect(hubLink).toHaveAttribute('href', 'https://bookshelf.asayake.org/hahero/');
        // リンクの文字は「ハブで見る」のみ (②指摘 2026-10-29: 狭幅でURLが途中で切れて見えていた)。
        await expect(hubLink).toHaveText('Asayake Reads で見る');
        await expect(hubLink).toHaveAttribute('title', 'https://bookshelf.asayake.org/hahero/');

        await closePublishPanelIfOpen(page);
        await goBack(page);
        await expect(page.locator('#art-list-view')).toBeVisible();
        const row = page.locator('.pp-row', { hasText: 'ハブ導線確認' });
        // イシュー#442: 記事カードのリンクは記事URL1本のみ(.pp-row-hubは撤去済み)
        await expect(await artRowUrlLink(row)).toHaveCount(1); // #785: 格子では ⋯ の「公開ページを開く」1本
        await expect(row.locator('.pp-row-hub')).toHaveCount(0);
        // 本棚トップの導線は足さない: 格子では開く＝絵1つ・⋯ の中は 公開ページを開く1本＋公開1つ (前の形はボタン列 更新・編集 の2)
        if (await row.evaluate(el => el.classList.contains('pp-card'))) {
            await expect(row.locator('.pp-card-art')).toHaveCount(1);
            await expect(page.locator('#art-row-menu a:not([hidden])')).toHaveCount(1);
            await expect(page.locator('#art-row-menu [data-row-act="publish"]:not([hidden])')).toHaveCount(1);
            await closeArtRowMenu(page);
        } else {
            await expect(row.locator('.pp-row-actions button:not([data-act="more"])')).toHaveCount(2);
        }
        expect(errors).toEqual([]);
    });

    // イシュー#442 (旧#345 C案): 自前公開(GitHub)はハブの索引に載らず本棚トップも存在しないため「ハブで見る」は出さない。
    test('公開先がGitHubの記事は、記事カード・公開パネルのどちらにも「ハブで見る」行が出ない (イシュー#442)', async ({ page }) => {
        const { errors, hubCaptured } = await bootAppForPublish(page);
        await page.evaluate(() => {
            const cfg = SyncConfigManager.load();
            cfg.publish = { target: 'github', owner: 'hahero', repo: 'hahero.github.io' };
            cfg.github = { token: 'gho_test' };
            SyncConfigManager.save(cfg);
        });
        await page.evaluate(() => window.bookshelf.openPublishPagesModal());
        await page.click('#art-new');
        await page.fill('#art-title', 'GitHub公開確認');
        await addBlock(page, 'text', 'first');
        await fillTextBlock(page, '本文');
        await flushArtSaveAndRemote(page);
        await expect(page.locator('#art-save-status')).toHaveText(/^(保存しました|✓ 保存済み \d{1,2}:\d{2})$/, { timeout: 3000 }); // #771 ④
        // GitHub 公開は adapter 差し替え無しでは実ネットワークに出てしまうため、ストアへ直接
        // published:true + publicId を与えて一覧再描画だけで検証する (他の GitHub 公開テストと同じ型)。
        await page.evaluate(async (id) => {
            await window.bookshelf.publishArticleStore.update(id, { published: true, publicId: 'ghpub1' });
        }, await getArtEditingId(page));
        await runArtRenderPublishPanel(page);
        await expect(page.locator('#art-pub-target .art-pub-hub-link')).toHaveCount(0);
        await runArtRenderList(page);
        await closePublishPanelIfOpen(page);
        await goBack(page);
        await expect(page.locator('#art-list-view')).toBeVisible();
        const row = page.locator('.pp-row', { hasText: 'GitHub公開確認' });
        await expect(row.locator('.pp-row-hub')).toHaveCount(0);
        expect(errors.filter(e => !/Failed to load resource/.test(e))).toEqual([]);
    });

    // イシュー#154: bookshelfBase (username 設定済み) が無い場合の安全網。ゲート (username-publish-gate)
    // により通常は username 未設定でハブ公開はブロックされるため、この状態は「一度 username を設定して
    // 公開した後に何らかの理由で bookshelfBase が失われた」ケースを模して直接 cfg を書き換えて再現する。
    test('bookshelfBase が無い記事はpublicBaseへフォールバックする (username未設定ユーザを壊さない, イシュー#154)', async ({ page }) => {
        const { hubCaptured } = await bootAppForPublish(page);
        await page.evaluate(() => window.bookshelf.openPublishPagesModal());
        await page.click('#art-new');
        await page.fill('#art-title', 'フォールバック確認');
        await addBlock(page, 'text', 'first');
        await fillTextBlock(page, '本文');
        await flushArtSaveAndRemote(page);
        await expect(page.locator('#art-save-status')).toHaveText(/^(保存しました|✓ 保存済み \d{1,2}:\d{2})$/, { timeout: 3000 }); // #771 ④
        await publishViaPanel(page);
        await expect(page.locator('.cfm-box')).toBeVisible();
        await page.click('.cfm-ok');
        await expect.poll(() => hubCaptured.files).not.toBeNull();
        const id = await getArtEditingId(page);
        const article = await page.evaluate((id) => window.bookshelf.publishArticleStore.get(id), id);

        // bookshelfBase を失った状態を模し、一覧を再描画させる
        await page.evaluate(() => {
            const cfg = SyncConfigManager.load();
            cfg.hub.bookshelfBase = null;
            SyncConfigManager.save(cfg);
        });
        await closePublishPanelIfOpen(page);
        await goBack(page);
        await expect(page.locator('#art-list-view')).toBeVisible();
        const urlLink = (await artRowUrlLink(page.locator('#art-list .pp-row').first())).first(); // #785: ⋯ の「公開ページを開く」
        await expect(urlLink).toHaveAttribute('href', `${HUB}/public/sid/${article.publicId}/`);
    });

    // イシュー#154: 設定画面 (同期タブ) の「公開 URL: ...」表示 (_reflectPublishHubStatus) も
    // hub.publicBase 固定だった。bookshelfBase (新形式) を優先することを検証する。
    test('設定画面の「公開 URL:」表示は新形式(bookshelfBase)を優先する (イシュー#154)', async ({ page }) => {
        await bootAppForPublish(page);
        // イシュー#442: publish-target-select は #/publish/settings (旧 #publish-section) へ移設済み(ADR-145)
        await page.evaluate(() => window.bookshelf.openPublishSettingsModal());
        await expect(page.locator('#publish-settings-modal')).toHaveClass(/show/);
        // イシュー#442: publish-target-select は「公開先の変更(通常は触りません)」の折りたたみの中にあり
        // 既定で閉じている(ADR-099)。旧経路の_scrollSettingsToが開いていたのを、ここで明示的に開く。
        await page.evaluate(() => { document.getElementById('publish-target-details').open = true; });
        // bootAppForPublish の初期設定は既に target=hub のため、一旦 github へ切替えて戻すことで
        // change イベントを確実に発火させ、_reflectPublishHubStatus を再実行させる。
        await page.selectOption('#publish-target-select', 'github');
        await page.selectOption('#publish-target-select', 'hub');
        await expect(page.locator('#publish-hub-status')).toContainText('https://bookshelf.asayake.org/hahero/');

        // bookshelfBase を失った状態 (フォールバック) でも publicBase で表示は出る
        await page.evaluate(() => {
            const cfg = SyncConfigManager.load();
            cfg.hub.bookshelfBase = null;
            SyncConfigManager.save(cfg);
        });
        await page.selectOption('#publish-target-select', 'github');
        await page.selectOption('#publish-target-select', 'hub');
        await expect(page.locator('#publish-hub-status')).toContainText(`${HUB}/public/sid/`);
    });

    // イシュー#154 (②レビュー指摘): 旧 pages.json からの移行データ (migrateFromLegacyIfNeeded) は
    // published をそのまま引き継ぐが publicId は null 固定のため、「公開済みなのに publicId 未発番」
    // という状態が実在しうる (実際のハブデータで確認された)。URL 表示を空にするだけだと
    // 「公開したはずなのにリンクが出ない」という別の不可解さになるため、理由と次の一手 (更新ボタン)
    // が分かる注記を出すこと、かつ「更新」を押せば実際に発番されリンクが復活することを検証する。
    test('公開済みなのにpublicId未発番の記事は理由の注記が出て、「更新」を押すと発番されURLが表示される (イシュー#154)', async ({ page }) => {
        const { hubCaptured } = await bootAppForPublish(page);
        await page.evaluate(() => window.bookshelf.openPublishPagesModal());
        // 旧移行データを模して published:true / publicId:null の記事を直接注入する
        await page.evaluate(async () => {
            const store = window.bookshelf.publishArticleStore;
            await store.create({ title: '移行済み記事', published: true, blocks: [{ id: 'b1', type: 'text', markdown: '本文' }] });
        });
        await runArtRenderList(page);
        await expect(page.locator('#art-list-view')).toBeVisible();

        const row = page.locator('.pp-row', { hasText: '移行済み記事' });
        const isCard = await row.evaluate(el => el.classList.contains('pp-card'));
        // #785: 格子では未発番の間は ⋯ に「公開ページを開く」を出さない (注記の行は無い)。前の形は注記の行
        if (!isCard) await expect(row.locator('.pp-row-url')).toHaveText('公開URLを準備中です。「更新」を押すと発行されます。');
        await expect(await artRowUrlLink(row)).toHaveCount(0);
        await closeArtRowMenu(page);

        await clickArtRowAct(row, 'republish');
        // 無料プランは初回公開時に同意ダイアログを挟む (このテストではまだ同意していない)
        await expect(page.locator('.cfm-box')).toBeVisible();
        await page.click('.cfm-ok');
        await expect.poll(() => hubCaptured.files).not.toBeNull();

        const id = await page.evaluate(() => window.bookshelf.publishArticleStore.articles().find(a => a.title === '移行済み記事').id);
        const article = await page.evaluate((id) => window.bookshelf.publishArticleStore.get(id), id);
        expect(article.publicId).toBeTruthy();
        await expect.poll(async () => { await closeArtRowMenu(page); return (await artRowUrlLink(row)).first().getAttribute('href'); })
            .toBe(`https://bookshelf.asayake.org/hahero/${article.publicId}/`);
    });

    // U1 (イシュー#276): updatedAt > lastBuiltAt (公開中・未反映の変更あり) の表示切り替え
    test('公開直後は「公開する」のまま。その後の編集で「公開後に変更あり」と「更新」に変わる (U1)', async ({ page }) => {
        const { errors } = await bootAppForPublish(page);
        await page.evaluate(() => window.bookshelf.openPublishPagesModal());
        await page.click('#art-new');
        await page.fill('#art-title', '更新前のタイトル');
        await addBlock(page, 'shelf', 'last'); // X3(イシュー#528): 「本」単体ブロックの新規追加入口は無い
        await page.locator('#art-drawer-list .art-drawer-item').first().click();
        // イシュー#770 (#759-1): PC でも引き出しは真ん中のシート＝本棚ブロックで開いたままの幕を閉じてから次を押す
        await closeArtSheet(page);
        await publishViaPanel(page);
        // 無料プラン (ハブ) は初回公開時に同意ダイアログが挟まる
        await expect(page.locator('.cfm-box')).toBeVisible();
        await page.click('.cfm-ok');
        await expect(page.locator('#art-pub-done')).toBeVisible();

        // 公開直後: updatedAt <= lastBuiltAt のため通常表記のまま
        await expect(page.locator('#art-pub-title-text')).toHaveText('公開');
        await expect(page.locator('#art-pub-go-label')).toHaveText('公開する');
        await closePublishPanelIfOpen(page);
        await expect(page.locator('#art-publish-header .art-hd-lbl')).toHaveText('公開する');
        await expect(page.locator('#art-save-status')).not.toHaveClass(/is-stale/);

        // タイトルを変更して保存 (リモートへも反映) → updatedAt が lastBuiltAt を追い越す
        await page.fill('#art-title', '更新後のタイトル');
        await flushArtSave(page);
        await flushArtRemoteNow(page);
        await expect(page.locator('#art-save-status')).toHaveText('● 公開後に変更あり');
        await expect(page.locator('#art-save-status')).toHaveClass(/is-stale/);
        await expect(page.locator('#art-publish-header .art-hd-lbl')).toHaveText('更新');
        await expect(page.locator('#art-publish-header')).toHaveAttribute('aria-label', '更新');

        // 公開パネルの見出し/ボタンも更新表記になる
        await openPublishPanel(page);
        await expect(page.locator('#art-pub-title-text')).toHaveText('公開中の記事を更新');
        await expect(page.locator('#art-pub-go-label')).toHaveText('更新する');
        expect(errors).toEqual([]);
    });

    // 本棚トップの配色 (ADR-144・イシュー#408 案A): 公開パネルの一覧ビューに新設した「本棚トップの見た目」。
    // 記事の「見た目」ブロックと同じ部品(_artThemeItems('color'))・同じ操作で選べる。選択→保存は即時
    // (saveSiteTheme)だが、本棚トップ(index.html)への反映は次の公開操作のタイミング(案A)。
    test('[今の道] 本棚トップの配色: 共有ハブ公開時だけ「本棚トップの見た目」が出る。選ぶと保存され、次の公開で本棚トップのdata-colorに反映される (ADR-144・イシュー#408)', async ({ page }) => {
        const { errors, hubCaptured } = await bootAppForPublish(page);
        // イシュー#442: 「本棚トップの見た目」は一覧から #/publish/settings へ移設済み(ハヘロ指摘①・ADR-145)
        await page.evaluate(() => window.bookshelf.openPublishSettingsModal());

        const block = page.locator('#art-site-theme');
        await expect(block).toBeVisible();
        // イシュー#430: 選択肢は既定で閉じている(選択中の1行だけ表示)。開閉トグルを押してから選ぶ。
        await page.click('#art-site-theme-toggle');
        // 既定(aqua-white)で始まり、選択済み行が1つだけ aria-checked=true
        await expect(block.locator('[aria-checked="true"]')).toHaveCount(1);
        await expect(block.locator('[data-site-theme-color="aqua-white"]')).toHaveAttribute('aria-checked', 'true');

        await block.locator('[data-site-theme-color="rose-dark"]').click();
        await expect(block.locator('[data-site-theme-color="rose-dark"]')).toHaveAttribute('aria-checked', 'true');
        // 既定 (#817 案C) は保存の知らせを題の下の1行へまとめる (イシュー#820)＝色の箱の中には出ない
        await expect(page.locator('#pub-profile-saved')).toBeVisible();
        await expect(page.locator('#pub-profile-saved')).toContainText('保存しました');
        await expect(page.locator('#art-site-theme-hint')).toBeHidden();
        await expect(page.locator('#art-site-theme-current')).toContainText('ローズ');

        // 保存先(private/publish/site.json)に実際に書かれている (store経由の読み戻しで確認)
        await expect.poll(() => page.evaluate(() => window.bookshelf.publishArticleStore.loadSiteTheme())).toBe('rose-dark');

        // 記事を1本作って公開 → hubCaptured.files の index.html (本棚トップ) に反映されている
        // イシュー#442: 見た目選択は設定モーダル側のため、一覧へ戻ってから新規作成する
        await page.evaluate(() => window.bookshelf.closePublishSettingsModal());
        await page.evaluate(() => window.bookshelf.openPublishPagesModal());
        await page.click('#art-new');
        await page.fill('#art-title', '配色反映テスト');
        await addBlock(page, 'text', 'first');
        await fillTextBlock(page, '本文');
        await flushArtSaveAndRemote(page);
        await expect(page.locator('#art-save-status')).toHaveText(/^(保存しました|✓ 保存済み \d{1,2}:\d{2})$/, { timeout: 3000 }); // #771 ④
        await publishViaPanel(page);
        await expect(page.locator('.cfm-box')).toBeVisible();
        await page.click('.cfm-ok');
        await expect.poll(() => hubCaptured.files).not.toBeNull();

        const indexFile = hubCaptured.files.find((f) => f.path === 'index.html');
        expect(indexFile).toBeTruthy();
        expect(indexFile.content).toContain('data-color="rose-dark"');
        // 記事個別ページには影響しない (既定テーマのまま)
        const articleFile = hubCaptured.files.find((f) => f.path.endsWith('/index.html') && f.path !== 'index.html');
        expect(articleFile.content).not.toContain('data-color="rose-dark"');
        expect(errors).toEqual([]);
    });

    test('[今の道] 本棚トップの配色: 自前公開(GitHub)では「本棚トップの見た目」を出さない(/topが存在しないのと同じ理由・ADR-144)', async ({ page }) => {
        const errors = [];
        page.on('console', (msg) => { if (msg.type() === 'error') errors.push(msg.text()); });
        page.on('pageerror', (err) => errors.push(String(err)));
        await page.addInitScript(([u, l]) => {
            localStorage.setItem('virtualBookshelf_userData', u);
            localStorage.setItem('virtualBookshelf_library', l);
            localStorage.setItem('bookshelf_sync', JSON.stringify({ method: 'local', publish: { target: 'github', owner: 'tester', repo: 'bookshelf-public' } }));
        }, [fixtureUserData, fixtureLibrary]);
        await page.goto('index.html');
        await page.waitForFunction(() => window.bookshelf && window.bookshelf.userData);
        await page.evaluate(() => window.bookshelf.openPublishPagesModal());
        await expect(page.locator('#art-site-theme')).toBeHidden();
        expect(errors).toEqual([]);
    });

    // イシュー#430 (②承認): 本棚トップの見た目を1行表示+開閉トグルにしたことで、公開記事モーダルの
    // 初期表示で記事一覧の1件目が画面内(1080p)に見えるようにする、という完了条件を実測で確かめる。
    test('1080pで公開記事モーダルの初期表示時、記事一覧の1件目がviewport内に見えている (イシュー#430)', async ({ page }) => {
        const { errors } = await bootAppForPublish(page);
        await page.setViewportSize({ width: 1920, height: 1080 });
        // openPublishPagesModal() は内部で publishArticleStore.load() を呼び、メモリ上の
        // articles を読み直す(ストレージ優先)。先にモーダルを開いてから作成+再描画する。
        await page.evaluate(() => window.bookshelf.openPublishPagesModal());
        await createArticlesAndRenderList(page, [
            { title: '記事A', published: true, blocks: [] },
            { title: '記事B', published: true, blocks: [] },
            { title: '記事C', published: false, blocks: [] }
        ]);
        const row = await rectOf(page, '#art-list .pp-row');
        expect(row.top).toBeGreaterThanOrEqual(0);
        expect(row.bottom).toBeLessThanOrEqual(1080);
        expect(errors).toEqual([]);
    });

    // イシュー#430 (②承認完了条件): 1920x1080でエディタの本文欄+プレビューの合計幅が1600px以上。
    // 回帰検出: 901px以上のメディアクエリに旧 width:min(1240px,...) が残っており、全画面化
    // (基本ルールのwidth:100vw)が上書きされていた実機バグを本テストで再発防止したい。
    // イシュー#448引き継ぎ(②差し戻し(3)): skipの原因は #art-new クリック前に openPublishPagesModal
    // (モーダルを開く処理)を呼んでいなかったこと。今回のページ化でモーダルを開く呼び方そのものは
    // 変わらない(_artDoOpenPublishList→_artShowList→overlays.open)ため、ここを足してunskipを試す。
    test('1920x1080で文章ブロック編集時、本文欄+プレビューの合計幅が1600px以上 (イシュー#430/#448)', async ({ page }) => {
        const { errors } = await bootAppForPublish(page);
        await page.setViewportSize({ width: 1920, height: 1080 });
        await page.evaluate(() => window.bookshelf.openPublishPagesModal());
        await expect(page.locator('#publish-pages-modal')).toHaveClass(/show/);
        await page.click('#art-new');
        await addBlock(page, 'text', 'first');
        const modalWidth = await page.evaluate(() => document.querySelector('.art-modal-content').getBoundingClientRect().width);
        expect(modalWidth).toBeGreaterThanOrEqual(1800); // 全画面(100vw)であること
        const canvas = await rectOf(page, '#art-canvas');
        const blocks = await rectOf(page, '#art-blocks');
        const total = (canvas.right - canvas.left) + (blocks.right - blocks.left);
        expect(total).toBeGreaterThanOrEqual(1600);
        expect(errors).toEqual([]);
    });

    // イシュー#442: 記事カードのリンクが1本であることを一覧側で確かめる(リンク1本化を実装済み・unskip)。
    test('記事カード1件あたりのリンクが1本である (イシュー#442)', async ({ page }) => {
        const { errors } = await bootAppForPublish(page);
        await page.evaluate(() => window.bookshelf.openPublishPagesModal());
        await page.click('#art-new');
        await page.fill('#art-title', 'リンク1本化確認用');
        await addBlock(page, 'text', 'first');
        await fillTextBlock(page, '本文');
        await flushArtSaveAndRemote(page);
        await expect(page.locator('#art-save-status')).toHaveText(/^(保存しました|✓ 保存済み \d{1,2}:\d{2})$/, { timeout: 3000 }); // #771 ④
        await closePublishPanelIfOpen(page);
        await goBack(page);
        // イシュー#442: 一覧の記事行から直接「公開」ボタンを押す(publishViaPanelは記事編集画面前提のため不適)
        const row = page.locator('.pp-row', { hasText: 'リンク1本化確認用' });
        await clickArtRowAct(row, 'publish');
        await expect(page.locator('.cfm-box')).toBeVisible();
        await page.click('.cfm-ok');
        // #785: 格子では行の中にリンクは無く、⋯ の「公開ページを開く」1本 (前の形は行の URL の1本)
        await expect.poll(async () => { await closeArtRowMenu(page); return (await artRowUrlLink(row)).count(); }).toBe(1);
        if (await row.evaluate(el => el.classList.contains('pp-card'))) await expect(row.locator('a')).toHaveCount(0);
        expect(errors).toEqual([]);
    });

    // イシュー#442(③差し戻し2026-11-02 02:01): #/publish 等のURLルートはこのイシューでは入れない
    // (戻るの段がずれるため・後続イシューで入れる)。公開一覧・公開設定は他モーダルと同じ
    // _modalHistPush/Pop 方式のまま。このテストはPC幅(このファイルの既定viewport)なので
    // _modalHistPushはhistoryに積まない(PC幅は旧仕様どおり履歴を使わない)→×クリックのDOM開閉だけ確認。
    // history.back() 経由の戻る検証はスマホ幅前提のback-nav-matrix.spec.js側(A29/A32/A34/A35/A36等)が担う。
    test('公開一覧モーダル・公開の設定モーダル: ×で閉じる (PC幅, イシュー#442)', async ({ page }) => {
        const { errors } = await bootAppForPublish(page);
        await page.evaluate(() => window.bookshelf.openPublishPagesModal());
        await expect(page.locator('#publish-pages-modal')).toHaveClass(/show/);
        await expect(page.locator('#art-list-view')).toBeVisible();
        await page.click('#publish-pages-close');
        await expect(page.locator('#publish-pages-modal')).not.toHaveClass(/show/);

        await page.evaluate(() => window.bookshelf.openPublishSettingsModal());
        await expect(page.locator('#publish-settings-modal')).toHaveClass(/show/);
        // #817 案C (既定・全画面) は × の代わりに頭の「← 公開の一覧」(× と同じ道)。見た目 '0' の時は ×
        if (await page.locator('#pub-look-back').isVisible()) await page.click('#pub-look-back');
        else await page.click('#publish-settings-close');
        await expect(page.locator('#publish-settings-modal')).not.toHaveClass(/show/);
        expect(errors).toEqual([]);
    });

    // イシュー#442・ハヘロ指摘②: 60字タイトルでもタイトル行と状態行が重ならず、カード幅からはみ出さないことを座標で測る
    for (const vp of [{ width: 390, height: 844 }, { width: 1280, height: 900 }]) {
        test(`60字タイトルでタイトル行と状態行が重ならずカード幅に収まる (${vp.width}x${vp.height}, イシュー#442)`, async ({ page }) => {
            const { errors } = await bootAppForPublish(page);
            const longTitle = 'ソフトウェア設計とアーキテクチャの基礎から学ぶ長いタイトルの本をまとめて紹介する記事のサンプル用タイトルです六十字';
            await page.evaluate(() => window.bookshelf.openPublishPagesModal());
            await page.click('#art-new');
            await page.fill('#art-title', longTitle);
            await addBlock(page, 'text', 'first');
            await fillTextBlock(page, '本文');
            await flushArtSaveAndRemote(page);
            await expect(page.locator('#art-save-status')).toHaveText(/^(保存しました|✓ 保存済み \d{1,2}:\d{2})$/, { timeout: 3000 }); // #771 ④
            await closePublishPanelIfOpen(page);
            await goBack(page);
            await page.setViewportSize(vp);
            const row = page.locator('.pp-row', { hasText: longTitle.slice(0, 10) });
            await expect(row).toBeVisible();
            // #785: 格子のカードでは題は絵の枠 (.pp-card-art)・状態は下の行 (.pp-card-foot)
            const isCard = await row.evaluate(el => el.classList.contains('pp-card'));
            const titleBox = await row.locator(isCard ? '.pp-card-art' : '.pp-row-title').boundingBox();
            const statusBox = await row.locator(isCard ? '.pp-card-foot' : '.pp-row-status-line').boundingBox();
            const rowBox = await row.boundingBox();
            // タイトル行の下端が状態行の上端以下 (y範囲が交わらない)
            expect(titleBox.y + titleBox.height).toBeLessThanOrEqual(statusBox.y + 0.5);
            // タイトル行・状態行ともカード幅からはみ出さない
            expect(titleBox.x + titleBox.width).toBeLessThanOrEqual(rowBox.x + rowBox.width + 0.5);
            expect(statusBox.x + statusBox.width).toBeLessThanOrEqual(rowBox.x + rowBox.width + 0.5);
            expect(errors).toEqual([]);
        });
    }
});

test.describe('記事エディタ: スマホでの操作 (390x844・タッチ有効)', () => {
    test.use({ viewport: { width: 390, height: 844 }, hasTouch: true });

    test('プレビューを開いて戻ると、プレビューだけ閉じエディタは残る (履歴統合)', async ({ page }) => {
        const errors = await bootApp(page);
        await page.evaluate(() => localStorage.setItem('bookshelf.flag.artSwipeExit', '0')); // #771: 前の形 (#279 の1段ずつ)。新しい形の編集からの戻るは standard-ops の (#771) の test
        await page.evaluate(() => window.bookshelf.openPublishPagesModal());
        await page.click('#art-new');
        await addBlock(page, 'text', 'first');
        await fillTextBlock(page, '本文');

        await openPreview(page);
        await expect(page.locator('#pp-preview-modal')).toHaveClass(/show/);
        await page.goBack();
        await expect(page.locator('#pp-preview-modal')).not.toHaveClass(/show/);
        await expect(page.locator('#publish-pages-modal')).toHaveClass(/show/);
        await expect(page.locator('#art-edit-view')).toHaveAttribute('data-art-mode', 'edit');

        // イシュー#279: さらに戻ると「編集状態」の段が閉じ、閲覧状態に戻る (段飛ばししない)
        await page.goBack();
        await expect(page.locator('#art-edit-view')).toHaveAttribute('data-art-mode', 'view');
        await expect(page.locator('#publish-pages-modal')).toHaveClass(/show/);

        // さらに戻ると「閲覧状態」の段が閉じ、一覧に戻る (エディタはまだ残る)
        await page.goBack();
        await expect(page.locator('#art-list-view')).toBeVisible();
        await expect(page.locator('#publish-pages-modal')).toHaveClass(/show/);

        // さらに戻ると記事エディタモーダル自体も閉じる
        await page.goBack();
        await expect(page.locator('#publish-pages-modal')).not.toHaveClass(/show/);
        expect(page.url()).toContain('index.html');
        expect(errors).toEqual([]);
    });

});

// 実機報告「ドラッグが効かない」(2026-08-16) の再現用。上のドラッグ2件は 390x844+hasTouch
// でしか打っておらず、本人が触っているのは PC 幅のマウス操作なので同じ経路を素の viewport
// (1280x720・タッチ無し) でも打つ。pointerType が touch と mouse で分岐する余地を潰す。
test.describe('記事エディタ: PC幅での操作 (1280x720・マウス)', () => {
});

// イシュー#347: d16fdcc (#335) で記事プレビューに <script type="application/ld+json"> (JSON-LD) が
// 追加されたため、旧来の「<script タグ丸ごと禁止」判定では正当な JSON-LD まで誤検出する。
// type が application/ld+json の script だけを許可し、実行可能な script (type 無し・text/javascript・
// module 等) の混入はこれまでどおり検出する。開始タグの配列 (空なら問題無し) を返す。
function findDisallowedScriptTags(html) {
    const openTags = html.match(/<script\b[^>]*>/gi) || [];
    return openTags.filter(tag => {
        const m = tag.match(/\btype\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i);
        const type = (m ? (m[1] ?? m[2] ?? m[3]) : '').trim().toLowerCase();
        return type !== 'application/ld+json';
    });
}

test.describe('記事エディタ: A系実機バグ回帰 (イシュー#29)', () => {
    test('本棚ブロックが0冊のとき空状態の案内が縦に潰れず表示される (A-3回帰)', async ({ page }) => {
        const errors = await bootApp(page);
        await page.evaluate(() => window.bookshelf.openPublishPagesModal());
        await page.click('#art-new');
        await addBlock(page, 'shelf', 'first');

        // イシュー#268: 全画面編集の本棚ブロックは「本（0冊）」の見出しと常駐の追加ボタン (.art-fs-add) を出す。
        // 潰れないことはこのボタン自体の高さ/幅で見る。
        const target = page.locator('.art-block.is-fs-target');
        await expect(target.locator('.art-fs-sec')).toHaveText('本（0冊）');
        const box = await target.locator('.art-fs-add').boundingBox();
        expect(box.height).toBeGreaterThan(30);
        expect(box.width).toBeGreaterThan(200);
        expect(errors).toEqual([]);
    });

    test('プレビューを複数回開閉してもコンソールエラー・script混入が起きない (A-4回帰)', async ({ page }) => {
        const errors = await bootApp(page);
        await page.evaluate(() => window.bookshelf.openPublishPagesModal());
        await page.click('#art-new');
        await addBlock(page, 'text', 'first');
        await fillTextBlock(page, '本文');

        for (let i = 0; i < 3; i++) {
            await openPreview(page);
            await expect(page.locator('#pp-preview-modal')).toHaveClass(/show/);
            const srcdoc = await page.evaluate(() => document.getElementById('pp-preview-frame').srcdoc);
            expect(findDisallowedScriptTags(srcdoc)).toEqual([]);
            await page.click('#pp-preview-close');
            await expect(page.locator('#pp-preview-modal')).not.toHaveClass(/show/);
        }
        expect(errors).toEqual([]);
    });
});

test.describe('記事エディタ: 表示密度改善 (B, イシュー#29)', () => {
    async function addShelfWithBooks(page, n) {
        await addBlock(page, 'shelf', 'first');
        const drawerItems = page.locator('#art-drawer-list .art-drawer-item');
        const count = Math.min(n, await drawerItems.count());
        for (let i = 0; i < count; i++) { await drawerItems.nth(i).click(); }
        await closeArtSheet(page); // イシュー#770 (#759-1): PC の真ん中のシートの幕を閉じてから行の操作へ
    }

    test('本棚ブロックの既定密度はコンパクトリスト (1行1冊・34pxサムネ)', async ({ page }) => {
        const errors = await bootApp(page);
        await page.evaluate(() => window.bookshelf.openPublishPagesModal());
        await page.click('#art-new');
        await addShelfWithBooks(page, 3);

        await expect(page.locator('.art-shelf-list')).toBeVisible();
        await expect(page.locator('.art-shelf-grid')).toHaveCount(0);
        // イシュー#230: 密度トグルは撤去。チップは常に「短文メモ」表記・固定幅
        await expect(page.locator('.art-shelf-item').first().locator('.art-item-show-toggle').first()).toHaveText('短文メモ');
        expect(errors).toEqual([]);
    });

    // 「同じ本も何度でも配置可」の注記は不要 (本人指摘) のため削除した (イシュー#133)。
    test('「同じ本も何度でも配置可」の注記は表示されない (イシュー#133)', async ({ page }) => {
        const errors = await bootApp(page);
        await page.evaluate(() => window.bookshelf.openPublishPagesModal());
        await page.click('#art-new');
        await expect(page.locator('.art-drawer-note')).toHaveCount(0);
        await expect(page.locator('#art-drawer')).not.toContainText('同じ本も何度でも配置可');
        expect(errors).toEqual([]);
    });

    test('本の引き出しはコンパクトリスト (1行1冊・34pxサムネ、イシュー#34)', async ({ page }) => {
        const errors = await bootApp(page);
        await page.evaluate(() => window.bookshelf.openPublishPagesModal());
        await page.click('#art-new');
        await addBlock(page, 'shelf', 'first'); // イシュー#268: 本の引き出しは本棚の全画面編集で出る

        await expect(page.locator('.art-drawer-grid')).toHaveCount(0);
        const item = page.locator('#art-drawer-list .art-drawer-item').first();
        const box = await item.boundingBox();
        expect(box.height).toBeLessThanOrEqual(48);
        const coverBox = await item.locator('.art-cover').boundingBox();
        expect(Math.round(coverBox.width)).toBe(34);
        expect(Math.round(coverBox.height)).toBe(34);
        // イシュー#528 X3: NEWバッジは#430の撤去をここでも反映し、出さない
        await expect(item.locator('.art-drawer-item-badge')).toHaveCount(0);
        expect(errors).toEqual([]);
    });

    test('引き出しの検索でタイトル/著者を絞り込み、絞り込んだままでも配置できる (イシュー#34)', async ({ page }) => {
        const errors = await bootApp(page);
        await page.evaluate(() => window.bookshelf.openPublishPagesModal());
        await page.click('#art-new');
        await addBlock(page, 'shelf', 'first'); // イシュー#268: 本の引き出しは本棚の全画面編集で出る
        const search = page.locator('#art-drawer-search');
        const drawerItems = page.locator('#art-drawer-list .art-drawer-item');

        await expect(drawerItems).toHaveCount(5);

        await search.fill('3');
        await expect(drawerItems).toHaveCount(1);

        await search.fill('著者C');
        await expect(drawerItems).toHaveCount(2);

        // 絞り込んだ状態から本棚ブロックを追加し、同じ本を複数回配置できる (多重配置, ADR-058 §11.1)
        await closeArtSheet(page); // イシュー#770 (#759-1): PC の真ん中のシートの幕が＋を覆う＝閉じてから足す (足すとまた開く)
        await addBlock(page, 'shelf', 'first');
        await drawerItems.first().click();
        await drawerItems.first().click();
        await expect(page.locator('.art-shelf-item')).toHaveCount(2);

        await search.fill('');
        await expect(drawerItems).toHaveCount(5);

        await search.fill('zzz');
        await expect(drawerItems).toHaveCount(0);
        await expect(page.locator('.art-drawer-empty')).toBeVisible();
        expect(errors).toEqual([]);
    });
});

// 引き出しに本棚セレクタを付け、all固定だった引き出しを本棚で絞れるようにした (イシュー#99)。
// #133 で <select> からボタン+ポップオーバー (アイコン+パス表記) へ置換。
// 設計: 階層フラット列挙・ALL先頭固定/既定・検索と直列合成・配置済みブロックは無影響。
test.describe('記事エディタ: 引き出しの本棚セレクタ (イシュー#99・#133)', () => {
    async function pickDrawerShelf(page, internalId) {
        await page.click('#art-drawer-shelf-btn');
        await page.locator(`#art-drawer-shelf-popover [data-shelf-internal="${internalId}"]`).click();
    }

    test('本棚を選ぶとその本だけが並び、検索と併用でき、配置できる。本棚を切り替えても配置済みブロックは変化しない', async ({ page }) => {
        const errors = await bootApp(page);
        await page.evaluate(() => window.bookshelf.openPublishPagesModal());
        await page.click('#art-new');
        await addBlock(page, 'shelf', 'first'); // イシュー#268: 本の引き出しは本棚の全画面編集で出る

        const shelfLabel = page.locator('#art-drawer-shelf-label');
        const drawerItems = page.locator('#art-drawer-list .art-drawer-item');
        const search = page.locator('#art-drawer-search');

        // 既定は all (5冊, 既存の使い方を変えない)
        await expect(shelfLabel).toHaveText('すべての本');
        await expect(drawerItems).toHaveCount(5);

        // 本棚Bを選ぶ→Bの本だけが並ぶ (テスト本棚=3冊)
        await pickDrawerShelf(page, 'fixshelf01');
        await expect(drawerItems).toHaveCount(3);
        await expect(shelfLabel).toHaveText('テスト本棚');

        // 検索と併用できる (本棚内でさらにタイトルで絞る)
        await search.fill('3');
        await expect(drawerItems).toHaveCount(1);
        await expect(drawerItems.first()).toContainText('フィクスチャの本 3');

        // 絞り込んだ状態からクリックで配置できる
        await addBlock(page, 'shelf', 'first');
        await drawerItems.first().click();
        await expect(page.locator('.art-shelf-item')).toHaveCount(1);
        await expect(page.locator('.art-shelf-item').first()).toContainText('フィクスチャの本 3');

        // 本棚を切り替えても、既に配置済みのブロックは変化しない
        await search.fill('');
        await pickDrawerShelf(page, 'fixall001');
        await expect(drawerItems).toHaveCount(5);
        await expect(page.locator('.art-shelf-item')).toHaveCount(1);
        await expect(page.locator('.art-shelf-item').first()).toContainText('フィクスチャの本 3');

        await flushArtSaveAndRemote(page);
        await expect(page.locator('#art-save-status')).toHaveText(/^(保存しました|✓ 保存済み \d{1,2}:\d{2})$/, { timeout: 3000 }); // #771 ④
        expect(errors).toEqual([]);
    });

    test('本棚セレクタはアイコン付きカスタムリストで、ALL が先頭かつ既定選択', async ({ page }) => {
        const errors = await bootApp(page);
        await page.evaluate(() => window.bookshelf.openPublishPagesModal());
        await page.click('#art-new');
        await addBlock(page, 'shelf', 'first'); // イシュー#268: 本の引き出しは本棚の全画面編集で出る

        await expect(page.locator('#art-drawer-shelf-label')).toHaveText('すべての本');
        await page.click('#art-drawer-shelf-btn');
        const items = page.locator('#art-drawer-shelf-popover .art-drawer-shelf-item');
        const labels = await items.allTextContents();
        expect(labels[0]).toContain('すべての本');
        expect(labels.some(t => t.includes('テスト本棚'))).toBe(true);
        await expect(page.locator('#art-drawer-shelf-popover [data-shelf-internal="fixall001"]')).toHaveAttribute('aria-selected', 'true');
        // アイコンが乗っている (項目2)
        await expect(items.first().locator('.bs-popover-icon')).toBeVisible();
        expect(errors).toEqual([]);
    });

    test('キーボードで開閉・選択できる: トリガーへ Tab → Enter で開く → Tab → Enter で選択 → Esc で閉じてフォーカスが戻る', async ({ page }) => {
        const errors = await bootApp(page);
        await page.evaluate(() => window.bookshelf.openPublishPagesModal());
        await page.click('#art-new');
        await addBlock(page, 'shelf', 'first'); // イシュー#268: 本の引き出しは本棚の全画面編集で出る

        const btn = page.locator('#art-drawer-shelf-btn');
        await btn.focus();
        await expect(btn).toBeFocused();
        await page.keyboard.press('Enter');
        await expect(page.locator('#art-drawer-shelf-popover')).toBeVisible();
        await expect(btn).toHaveAttribute('aria-expanded', 'true');

        // Tab で1件目 (すべての本) → 2件目 (テスト本棚) の順にフォーカス移動し Enter で選択
        await page.keyboard.press('Tab');
        await page.keyboard.press('Tab');
        await page.keyboard.press('Enter');
        await expect(page.locator('#art-drawer-shelf-label')).toHaveText('テスト本棚');
        await expect(page.locator('#art-drawer-list .art-drawer-item')).toHaveCount(3);

        // Esc で閉じてトリガーへフォーカスが戻る
        await page.click('#art-drawer-shelf-btn');
        await expect(page.locator('#art-drawer-shelf-popover')).toBeVisible();
        await page.keyboard.press('Escape');
        await expect(page.locator('#art-drawer-shelf-popover')).toBeHidden();
        await expect(btn).toBeFocused();

        expect(errors).toEqual([]);
    });
});

// 本棚ブロックの一括操作を選択式にし Undo を付けた (イシュー#55)。
// 設計: 選択なしのブロックバーは要素5個以下・1件以上選択で選択バーが出る・一括適用は Undo 付きトースト。
// イシュー#166: 「このブロックに追加」ボタンが対象明示のため必須で1個増え、上限を6個以下に更新した
// (視覚ノイズは要素数の上限でなく既存アイコンとの視覚言語統一で抑える方針・step1で②承認済み)。
// ⚠️この上限は「操作要素を増やしすぎない」ための歯止め。#166で対象明示ボタンを1個追加した分の
// 必要最小限であり、これ以上増やす場合は要素数を上げるのでなく情報設計から見直すこと(②指摘)。
test.describe('本棚ブロックの操作整理 (イシュー#55)', () => {
    async function addShelfWithBooks(page, n) {
        await addBlock(page, 'shelf', 'first');
        const drawerItems = page.locator('#art-drawer-list .art-drawer-item');
        const count = Math.min(n, await drawerItems.count());
        for (let i = 0; i < count; i++) { await drawerItems.nth(i).click(); }
        await closeArtSheet(page); // イシュー#770 (#759-1): PC の真ん中のシートの幕を閉じてから行の操作へ
    }

    test('各行の短/長トグルは.art-chip-toggleで、オン時に aria-pressed と太字・背景色 (色以外の手掛かり) が付く (イシュー#170: .art-icon-toggle廃止・chip-toggleへ統一)', async ({ page }) => {
        const errors = await bootApp(page);
        await page.evaluate(() => window.bookshelf.openPublishPagesModal());
        await page.click('#art-new');
        await addShelfWithBooks(page, 1);

        const toggle = page.locator('.art-item-show-toggle').first();
        await expect(toggle).toHaveClass(/art-chip-toggle/);
        const off = await toggle.evaluate(el => {
            const s = getComputedStyle(el);
            return { fontWeight: s.fontWeight, background: s.backgroundColor, pressed: el.getAttribute('aria-pressed') };
        });
        expect(off.pressed).toBe('false');

        await toggle.click();
        const on = await toggle.evaluate(el => {
            const s = getComputedStyle(el);
            return { fontWeight: s.fontWeight, background: s.backgroundColor, pressed: el.getAttribute('aria-pressed') };
        });
        expect(on.pressed).toBe('true');
        // 色以外の手掛かり: on/off で太字・背景の有無そのものが切り替わっている (.art-chip-toggle.is-on)
        expect(on.fontWeight).not.toBe(off.fontWeight);
        expect(on.background).not.toBe(off.background);
        expect(errors).toEqual([]);
    });
});

// イシュー#133 項目3/5: 追加先ブロックの明示 (Nielsen #1 システム状態の可視性) とまとめて追加+歯止め。
test.describe('記事エディタ: 追加先ブロックの明示・まとめて追加 (イシュー#133)', () => {
    test('ブロックA作成→A強調→引き出しから追加→Aに入る。ブロックB作成→B強調に切替→引き出しから追加→Bに入る（Aは変化しない）', async ({ page }) => {
        const errors = await bootApp(page);
        await page.evaluate(() => window.bookshelf.openPublishPagesModal());
        await page.click('#art-new');

        // ブロックA作成: 追加直後は自動的に追加先としてアクティブになる
        await addBlock(page, 'shelf', 'first');
        const blockA = page.locator('.art-block').nth(0);
        await expect(blockA).toHaveClass(/is-add-target/);
        // イシュー#530(2・案i): 全画面編集中はヒントの元本棚名+「本棚ブロックN」の行を消し、
        // 「このブロックにN冊」だけにした(絞り込み「すべての本」ボタンとの文字列重複の解消)。
        await expect(page.locator('#art-drawer-target-hint')).toContainText('このブロックに0冊');

        // 引き出しから1冊クリック→Aに入る
        await page.locator('#art-drawer-list .art-drawer-item').first().click();
        await expect(blockA.locator('.art-shelf-item')).toHaveCount(1);

        // ブロックB作成 (末尾へ追加): 自動的にBがアクティブへ切り替わり、Aの強調は外れる
        await addBlock(page, 'shelf', 'last');
        const blockB = page.locator('.art-block').nth(1);
        await expect(blockB).toHaveClass(/is-add-target/);
        await expect(blockA).not.toHaveClass(/is-add-target/);
        // イシュー#530(2・案i): 同上。Bはまだ0冊
        await expect(page.locator('#art-drawer-target-hint')).toContainText('このブロックに0冊');

        // 引き出しから1冊クリック→Bに入る (Aは変化しない)
        await page.locator('#art-drawer-list .art-drawer-item').nth(1).click();
        await expect(blockB.locator('.art-shelf-item')).toHaveCount(1);
        await expect(blockA.locator('.art-shelf-item')).toHaveCount(1);

        // イシュー#268: ブロックAを全画面編集で開き直す→Aが再びアクティブになる (画面と実際の追加先が一致する)
        await leaveForm(page);
        await editArtBlockViaMenu(page, 0); // blockA(ブロック0番)を⋯メニューの「編集」で開き直す
        // イシュー#770(#759-1/2): 開き直しでは引き出しは自分で開かない＝本棚の「本を追加」で開く(PC もシート)
        await openArtSheet(page);
        await expect(blockA).toHaveClass(/is-add-target/);
        await expect(blockB).not.toHaveClass(/is-add-target/);
        // イシュー#530(2・案i): 同上。Aには既に1冊入っている
        await expect(page.locator('#art-drawer-target-hint')).toContainText('このブロックに1冊');
        await page.locator('#art-drawer-list .art-drawer-item').nth(2).click();
        await expect(blockA.locator('.art-shelf-item')).toHaveCount(2);
        await expect(blockB.locator('.art-shelf-item')).toHaveCount(1);

        expect(errors).toEqual([]);
    });

    test('まとめて追加: 検索で絞り込んだ状態は絞り込んだ分だけ追加され、閾値未満は確認ダイアログを挟まない', async ({ page }) => {
        const errors = await bootApp(page);
        await page.evaluate(() => window.bookshelf.openPublishPagesModal());
        await page.click('#art-new');
        await addBlock(page, 'shelf', 'first');

        await page.locator('#art-drawer-search').fill('3');
        await expect(page.locator('#art-drawer-list .art-drawer-item')).toHaveCount(1);
        const addAllBtn = page.locator('#art-drawer-add-all');
        await expect(addAllBtn).toContainText('表示中の1冊を追加');

        await addAllBtn.click();
        await expect(page.locator('.cfm-box')).toHaveCount(0);
        await expect(page.locator('.art-shelf-item')).toHaveCount(1);
        await expect(page.locator('.art-shelf-item').first()).toContainText('フィクスチャの本 3');

        // 絞り込みを解除すると「すべての本」5冊が対象になる (閾値未満のためここも確認なし)
        await page.locator('#art-drawer-search').fill('');
        await expect(addAllBtn).toContainText('表示中の5冊を追加');

        expect(errors).toEqual([]);
    });

    test('まとめて追加: 実データ相当(800冊)で閾値(50冊)超は確認ダイアログが出て、キャンセルなら追加されずOKなら全件追加される', async ({ page }) => {
        const errors = await bootAppWithManyBooks(page, 800);
        await page.evaluate(() => window.bookshelf.openPublishPagesModal());
        await page.click('#art-new');
        await addBlock(page, 'shelf', 'first');

        const addAllBtn = page.locator('#art-drawer-add-all');
        await expect(addAllBtn).toContainText('表示中の800冊を追加');

        // キャンセル: 追加されない
        await addAllBtn.click();
        await expect(page.locator('.cfm-box')).toBeVisible();
        await expect(page.locator('.cfm-message')).toContainText('800');
        await page.locator('.cfm-cancel').click();
        await expect(page.locator('.cfm-box')).toHaveCount(0);
        await expect(page.locator('.art-shelf-item')).toHaveCount(0);

        // OK: 表示中の800冊が全件追加される
        await addAllBtn.click();
        await page.locator('.cfm-ok').click();
        await expect(page.locator('.art-shelf-item')).toHaveCount(800, { timeout: 15000 });

        expect(errors).toEqual([]);
    });
});

// イシュー#133 項目6: 短/長トグルが何の話か分からない (本人指摘) への説明+メモ内容。
// hover-only は使えない (ui-standards/ux-heuristics) ため、フォーカス/タッチでも同じ内容に到達できることを検証する。
test.describe('記事エディタ: 短/長トグルの説明+メモ内容 (イシュー#133)', () => {
    async function addShelfWithBooks(page, n) {
        await addBlock(page, 'shelf', 'first');
        const drawerItems = page.locator('#art-drawer-list .art-drawer-item');
        const count = Math.min(n, await drawerItems.count());
        for (let i = 0; i < count; i++) { await drawerItems.nth(i).click(); }
        await closeArtSheet(page); // イシュー#770 (#759-1): PC の真ん中のシートの幕を閉じてから行の操作へ
    }

    test('キーボードフォーカスでツールチップが表示され、実際のメモ内容が入る。Escで閉じる', async ({ page }) => {
        const errors = await bootApp(page);
        await page.evaluate(() => window.bookshelf.openPublishPagesModal());
        await page.click('#art-new');
        await addShelfWithBooks(page, 2); // fixture: B000000001=メモ無, B000000002=memo:"テストメモ"

        const item2 = page.locator('.art-shelf-item').nth(1); // B000000002
        const shortToggle = item2.locator('.art-item-show-toggle[data-show-key="shortMemo"]');
        await expect(shortToggle).toHaveAttribute('aria-describedby', 'art-item-tooltip');

        await shortToggle.focus();
        const tip = page.locator('#art-item-tooltip');
        await expect(tip).toBeVisible();
        await expect(tip).toContainText('短文メモを表示する');
        await expect(tip).toContainText('テストメモ');

        // Esc で閉じる (title 属性だけでなく、フォーカス経由でも同じ内容に到達できたことの確認込み)
        await page.keyboard.press('Escape');
        await expect(tip).toBeHidden();

        // 評価トグル (fixture: B000000002 は rating:5) にフォーカス → 星5つ
        // (本棚は長文メモを選べない・イシュー#238のため、shortMemo に続くもう一方の検証キーは
        // 長文メモではなく評価にする)
        const ratingToggle = item2.locator('.art-item-show-toggle[data-show-key="rating"]');
        await ratingToggle.focus();
        await expect(tip).toBeVisible();
        await expect(tip).toContainText('評価を表示する');
        await expect(tip).toContainText('★★★★★');

        // blur でも消える (フォーカスが外れたら閉じる)
        await ratingToggle.blur();
        await expect(tip).toBeHidden();

        expect(errors).toEqual([]);
    });

    test('短文メモが空の本は「短文メモなし」、評価がある本は星で内容が出る', async ({ page }) => {
        const errors = await bootApp(page);
        await page.evaluate(() => window.bookshelf.openPublishPagesModal());
        await page.click('#art-new');
        await addShelfWithBooks(page, 1); // B000000001 = 短文メモ無・rating:5 (fixture-userdata)

        const item = page.locator('.art-shelf-item').first();
        const tip = page.locator('#art-item-tooltip');

        await item.locator('.art-item-show-toggle[data-show-key="shortMemo"]').focus();
        await expect(tip).toContainText('短文メモなし');

        await item.locator('.art-item-show-toggle[data-show-key="rating"]').focus();
        await expect(tip).toContainText('★★★★★');

        expect(errors).toEqual([]);
    });

    test('ホバーでもツールチップが表示される (フォーカス到達経路と同じ内容)', async ({ page }) => {
        const errors = await bootApp(page);
        await page.evaluate(() => window.bookshelf.openPublishPagesModal());
        await page.click('#art-new');
        await addShelfWithBooks(page, 2);

        const shortToggle = page.locator('.art-shelf-item').nth(1).locator('.art-item-show-toggle[data-show-key="shortMemo"]');
        await shortToggle.hover();
        const tip = page.locator('#art-item-tooltip');
        await expect(tip).toBeVisible();
        await expect(tip).toContainText('テストメモ');

        await page.mouse.move(0, 0);
        await expect(tip).toBeHidden();

        expect(errors).toEqual([]);
    });
});

test.describe('記事エディタ: 短/長トグルのツールチップ タッチ到達 (390x844・タッチ有効, イシュー#133)', () => {
    test.use({ viewport: { width: 390, height: 844 }, hasTouch: true });

    test('tap すると一定時間ツールチップが表示され、トグルも実行される', async ({ page }) => {
        const errors = await bootApp(page);
        await page.evaluate(() => window.bookshelf.openPublishPagesModal());
        await page.click('#art-new');
        await addBlock(page, 'shelf', 'first');
        await ensureDrawerSheetOpen(page); // イシュー#165: 900px以下はボトムシートを開かないと引き出しの本が見えない
        await page.locator('#art-drawer-list .art-drawer-item').nth(1).click(); // B000000002
        await closeDrawerSheetIfOpen(page); // 開いたままだとスクリムが後続のtap操作を遮る

        const shortToggle = page.locator('.art-shelf-item').first().locator('.art-item-show-toggle[data-show-key="shortMemo"]');
        await expect(shortToggle).not.toHaveClass(/is-on/);

        await shortToggle.tap();
        const tip = page.locator('#art-item-tooltip');
        await expect(tip).toBeVisible();
        await expect(tip).toContainText('テストメモ');
        // tap はトグルも実行する (表示/非表示の切替と、内容を見る手掛かりを両立させる設計)
        await expect(shortToggle).toHaveClass(/is-on/);

        // 一定時間後に自動で消える (タッチには hover/focusout に相当する「離れる」操作が無いため)
        await expect(tip).toBeHidden({ timeout: 4000 });

        expect(errors).toEqual([]);
    });
});

// 星(評価)トグル: 短文/長文メモと同じ仕組みに show.rating を乗せた (イシュー#135)。
test.describe('記事エディタ: 星(評価)トグル (イシュー#135)', () => {
    async function addShelfWithBooks(page, n) {
        await addBlock(page, 'shelf', 'first');
        const drawerItems = page.locator('#art-drawer-list .art-drawer-item');
        const count = Math.min(n, await drawerItems.count());
        for (let i = 0; i < count; i++) { await drawerItems.nth(i).click(); }
        await closeArtSheet(page); // イシュー#770 (#759-1): PC の真ん中のシートの幕を閉じてから行の操作へ
    }

    test('アイテムの星トグルはオン→保存→リロード→オンのまま (articles.json 永続化)', async ({ page }) => {
        const errors = await bootApp(page);
        await page.evaluate(() => window.bookshelf.openPublishPagesModal());
        await page.click('#art-new');
        await addShelfWithBooks(page, 1);

        const ratingToggle = page.locator('.art-item-show-toggle[data-show-key="rating"]').first();
        await expect(ratingToggle).not.toHaveClass(/is-on/);
        await ratingToggle.click();
        await expect(ratingToggle).toHaveClass(/is-on/);
        await flushArtSaveAndRemote(page);
        await expect(page.locator('#art-save-status')).toHaveText(/^(保存しました|✓ 保存済み \d{1,2}:\d{2})$/, { timeout: 3000 }); // #771 ④

        // articles.json 相当の書込結果を退避し、reload 後の新しい adapter へ再注入する
        // (bootApp の Map はブラウザコンテキストごと消えるため、reload では自動的に持ち越されない)。
        const persisted = await page.evaluate(() => window.bookshelf.storage.adapter.readJSON('private/publish/articles.json'));
        expect(persisted).toBeTruthy();

        const errors2 = await bootApp(page, persisted);
        await page.evaluate(() => window.bookshelf.openPublishPagesModal());
        await expect(page.locator('.pp-row')).toHaveCount(1);
        await page.locator('.pp-row [data-act="edit"]').first().click();

        const ratingToggleAfter = page.locator('.art-item-show-toggle[data-show-key="rating"]').first();
        await expect(ratingToggleAfter).toHaveClass(/is-on/);
        await expect(ratingToggleAfter).toHaveAttribute('aria-pressed', 'true');
        expect(errors).toEqual([]);
        expect(errors2).toEqual([]);
    });

    test('ブロック単位の星トグルも同じ操作感でオン/オフでき、短文/長文メモと並ぶ', async ({ page }) => {
        const errors = await bootApp(page);
        await page.evaluate(() => window.bookshelf.openPublishPagesModal());
        await page.click('#art-new');
        // X3(イシュー#528): 「本」単体ブロックの新規追加入口はシートから無くなったが、既存データ
        // (type:'book')の描画・機能は後方互換で残している。ここはその既存データを直接注入する。
        await page.evaluate(() => {
            const bs = window.bookshelf;
            bs._artDraft.blocks = [{ id: 'char-legacy-book-0', type: 'book', asin: 'B000000001', show: { shortMemo: false, longMemo: false, rating: false } }];
            bs._artRenderBlocks();
            bs._artEditBlock('char-legacy-book-0');
        });

        const toggles = page.locator('.art-book-show-toggle');
        await expect(toggles).toHaveCount(3);
        const ratingToggle = page.locator('.art-book-show-toggle[data-show-key="rating"]');
        await expect(ratingToggle).toHaveText('評価');
        await expect(ratingToggle).not.toHaveClass(/is-on/);
        await ratingToggle.click();
        await expect(ratingToggle).toHaveClass(/is-on/);
        expect(errors).toEqual([]);
    });

});

// イシュー#35: 同期先への保存・読込の失敗を握り潰さず画面に出す (例外の握り潰し修正)。
// この describe の各テストは意図的に adapter を失敗させるため、console.error が出ることを許容する
// (errors 配列を捕捉はするが空であることは assert しない)。
test.describe('保存/読込の失敗が画面に出る (イシュー#35)', () => {
    test('保存に失敗すると #art-save-status がエラー表示になり、直ると「保存しました」に変わる', async ({ page }) => {
        await bootApp(page);
        await page.evaluate(() => window.bookshelf.openPublishPagesModal());
        await page.click('#art-new');

        // writeJSON を必ず失敗させる (通信/認証/権限エラー等を想定)
        await page.evaluate(() => {
            window.bookshelf.storage.adapter.writeJSON = async () => { throw new Error('write failed'); };
        });
        await page.fill('#art-title', '保存できるはずのタイトル');
        // メモリ反映(600ms)は成功するので、リモートPUTを明示フラッシュしてから失敗を確認する (イシュー#142)
        await flushArtSaveAndRemote(page);
        await expect(page.locator('#art-save-status')).toHaveClass(/is-error/, { timeout: 3000 });
        await expect(page.locator('#art-save-status')).toContainText('保存できませんでした');
        await expect(page.locator('#art-save-retry')).toBeVisible();

        // 復旧: writeJSON を成功に戻して「もう一度保存」を押すと表示が変わる (成功/失敗で表示が変わることの検証)
        await page.evaluate(() => {
            const mem = new Map();
            window.bookshelf.storage.adapter.writeJSON = async (path, data) => { mem.set(path, data); };
        });
        await page.click('#art-save-retry');
        await expect(page.locator('#art-save-status')).toHaveText(/^(保存しました|✓ 保存済み \d{1,2}:\d{2})$/, { timeout: 3000 }); // #771 ④
        await expect(page.locator('#art-save-status')).not.toHaveClass(/is-error/);
        await expect(page.locator('#art-save-retry')).toBeHidden();
    });

    test('記事一覧の読込に失敗すると異常行が出て「0件」とは区別される・新規作成もできない', async ({ page }) => {
        await bootApp(page);
        await page.evaluate(() => {
            window.bookshelf.storage.adapter.readJSON = async () => { throw new Error('read failed'); };
        });
        await page.evaluate(() => window.bookshelf.openPublishPagesModal());

        await expect(page.locator('#art-list .pp-error')).toBeVisible();
        await expect(page.locator('#art-list')).not.toContainText('まだ公開記事がありません');
        await expect(page.locator('#art-new')).toBeDisabled();
    });

    test('読込失敗がハブの認証切れのときは再ログイン文言＋「設定を開く」で設定モーダルが開く', async ({ page }) => {
        await bootApp(page);
        await page.evaluate(() => {
            window.bookshelf.storage.adapter.readJSON = async () => { throw new window.HubAuthError('認証切れ'); };
        });
        await page.evaluate(() => window.bookshelf.openPublishPagesModal());

        await expect(page.locator('#art-list .pp-error')).toContainText('ログインが切れています');
        await page.click('#art-list [data-act="open-settings"]');
        await expect(page.locator('#settings-modal')).toHaveClass(/show/);
    });

    test('保存先に未接続のまま開くと通知が出て新規作成できない (編集させない)', async ({ page }) => {
        await bootApp(page);
        await mockSyncReady(page, false);
        await page.evaluate(() => window.bookshelf.openPublishPagesModal());

        await expect(page.locator('#art-store-notice')).toBeVisible();
        await expect(page.locator('#art-store-notice-text')).toContainText('接続していない');
        await expect(page.locator('#art-new')).toBeDisabled();
    });

    // 記事以外の握り潰し (B-1): 長文メモの読込失敗がテンプレートと取り違えられ、保存すると
    // 既存メモを上書きしてしまう事故を防ぐ。
    test('長文メモの読込に失敗すると、テンプレートで開かず読み込めなかった旨が出て保存が止まる', async ({ page }) => {
        await bootApp(page);
        await page.evaluate(() => {
            window.bookshelf.storage.adapter.readText = async () => { throw new Error('read failed'); };
        });
        await openBookMemoInAppEditor(page);

        await expect(page.locator('#book-memo-modal')).toHaveClass(/show/);
        await expect(page.locator('#book-memo-status')).toContainText('読み込めませんでした');
        // エディタは作られず、保存導線 (_bookMemoEditorContext) も張られていない (保存を止める)
        expect(await hasBookMemoEditor(page)).toBe(false);
        expect(await getBookMemoEditorContext(page)).toBeNull();
    });
});

// イシュー#59: 新規作成直後 (ブロック0個・実データ相当800冊の引き出し) にモーダルがビューポートに
// 収まらず外側スクロールが要る回帰。toBeVisible() は DOM 上可視なだけで通ってしまうため使わず、
// scrollHeight/clientHeight と getBoundingClientRect() を実測して判定する。
async function rectOf(page, selector) {
    return page.evaluate((sel) => {
        const el = document.querySelector(sel);
        const r = el.getBoundingClientRect();
        return { top: r.top, bottom: r.bottom, left: r.left, right: r.right, scrollHeight: el.scrollHeight, clientHeight: el.clientHeight };
    }, selector);
}

test.describe('記事エディタ: 新規作成直後がビューポートに収まる (実データ相当800冊, イシュー#59)', () => {
    for (const vp of [{ width: 1280, height: 720 }, { width: 1024, height: 600 }]) {
        test(`${vp.width}x${vp.height}: モーダルが外側スクロール無しで収まり、引き出しだけが内側スクロールする`, async ({ page }) => {
            await page.setViewportSize(vp);
            const errors = await bootAppWithManyBooks(page);
            await page.evaluate(() => window.bookshelf.openPublishPagesModal());
            await page.click('#art-new');
            await page.waitForSelector('#art-edit-view:not([hidden])');
            await addBlock(page, 'shelf', 'first'); // イシュー#268: 本の引き出しは本棚の全画面編集で出る

            const modal = await rectOf(page, '.modal-content');
            expect(modal.scrollHeight).toBeLessThanOrEqual(modal.clientHeight);

            const editView = await rectOf(page, '#art-edit-view');
            expect(editView.top).toBeGreaterThanOrEqual(0);
            expect(editView.bottom).toBeLessThanOrEqual(vp.height);

            const side = await rectOf(page, '.art-side');
            expect(side.top).toBeGreaterThanOrEqual(0);
            expect(side.bottom).toBeLessThanOrEqual(vp.height);

            // 内側スクロールが引き出しリストの1箇所だけであること (二重スクロールにしない)
            const drawerList = await rectOf(page, '.art-drawer-list');
            expect(drawerList.scrollHeight).toBeGreaterThan(drawerList.clientHeight);

            expect(errors).toEqual([]);
        });
    }
});

test.describe('記事エディタ: 新規作成直後のスマホ幅が横スクロールせず引き出しに到達できる (390x844・タッチ有効, イシュー#59)', () => {
    test.use({ viewport: { width: 390, height: 844 }, hasTouch: true });

    test('横スクロールが発生せず、下へスクロールすれば引き出しの本が見える', async ({ page }) => {
        const errors = await bootAppWithManyBooks(page);
        await page.evaluate(() => window.bookshelf.openPublishPagesModal());
        await page.click('#art-new');
        await page.waitForSelector('#art-edit-view:not([hidden])');
        await addBlock(page, 'shelf', 'first'); // イシュー#268: 本の引き出しは本棚の全画面編集で出る (スマホはボトムシート)

        const scrollWidth = await page.evaluate(() => document.documentElement.scrollWidth);
        expect(scrollWidth).toBeLessThanOrEqual(390);

        await ensureDrawerSheetOpen(page);
        await expect(page.locator('#art-drawer-list .art-drawer-item').first()).toBeVisible();

        expect(errors).toEqual([]);
    });
});

test.describe('記事エディタ: 空状態の案内 (イシュー#59)', () => {
    test('ブロック0個のとき案内が表示され、ブロックを1個追加すると消える', async ({ page }) => {
        const errors = await bootApp(page);
        await page.evaluate(() => window.bookshelf.openPublishPagesModal());
        await page.click('#art-new');

        await expect(page.locator('.art-empty')).toHaveCount(1);
        await expect(page.locator('.art-empty')).toContainText('ブロックがありません');
        // イシュー#279: 下部バーから「追加」を外した分、ブロック0個でも「＋ここに追加」(キャンバス内) が
        // 唯一の追加入口になる。編集状態にすると空でも必ず1個出ることを確認する。
        await page.click('#art-mode-edit');
        await expect(canvas(page).locator('.art-cv-ins-btn')).toHaveCount(1);

        await addBlock(page, 'text', 'first');

        await expect(page.locator('.art-block')).toHaveCount(1);
        await expect(page.locator('.art-empty')).toHaveCount(0);

        expect(errors).toEqual([]);
    });
});

// イシュー#82 回帰1: #art-edit-view[hidden] が同詳細度の後勝ちルールで無効化され、一覧と編集が
// 同時に表示されていた。toBeVisible() は DOM 上可視なだけで通ってしまう (hidden が効いていなくても
// display:flex で表示されていれば true になる) ため使わず、getComputedStyle().display で実測する。
async function displayOf(page, selector) {
    return page.evaluate((sel) => getComputedStyle(document.querySelector(sel)).display, selector);
}

test.describe('記事エディタ: 一覧⇄編集ビューの相互排他表示 (イシュー#82)', () => {
    test('記事2件以上ある状態で 新規作成→編集→←で一覧 を通しても、一覧に戻った時点で編集ビューが非表示になる', async ({ page }) => {
        const errors = await bootApp(page);
        await page.evaluate(() => window.bookshelf.openPublishPagesModal());

        // 記事を2件作る (依頼に沿って「記事が既に存在する状態」を再現する)
        await page.click('#art-new');
        await page.fill('#art-title', '記事1');
        await flushArtSaveAndRemote(page);
        await expect(page.locator('#art-save-status')).toHaveText(/^(保存しました|✓ 保存済み \d{1,2}:\d{2})$/, { timeout: 3000 }); // #771 ④
        await closePublishPanelIfOpen(page);
        await goBack(page);

        await page.click('#art-new');
        await page.fill('#art-title', '記事2');
        await flushArtSaveAndRemote(page);
        await expect(page.locator('#art-save-status')).toHaveText(/^(保存しました|✓ 保存済み \d{1,2}:\d{2})$/, { timeout: 3000 }); // #771 ④
        await closePublishPanelIfOpen(page);
        await goBack(page);

        await expect(page.locator('#art-list .pp-row')).toHaveCount(2);
        // 一覧表示中は編集ビューが非表示であること
        expect(await displayOf(page, '#art-edit-view')).toBe('none');

        // 一覧の行から編集を開く (逆方向: 開いたら一覧が非表示になること)
        await page.locator('#art-list .pp-row').first().locator('[data-act="edit"]').click();
        await page.waitForSelector('#art-edit-view:not([hidden])');
        expect(await displayOf(page, '#art-list-view')).toBe('none');

        // ← で一覧へ戻ると、編集ビューが非表示に戻ること (回帰1本体)
        await closePublishPanelIfOpen(page);
        await goBack(page);
        await page.waitForSelector('#art-list-view:not([hidden])');
        expect(await displayOf(page, '#art-edit-view')).toBe('none');
        expect(await displayOf(page, '#art-list-view')).not.toBe('none');

        // 再度編集へ入っても同じく一覧側が非表示になること (往復で崩れないことの確認)
        await page.locator('#art-list .pp-row').last().locator('[data-act="edit"]').click();
        await page.waitForSelector('#art-edit-view:not([hidden])');
        expect(await displayOf(page, '#art-list-view')).toBe('none');
        expect(await displayOf(page, '#art-edit-view')).not.toBe('none');

        expect(errors).toEqual([]);
    });
});

// イシュー#155: 本棚ブロックが shelfId:null のまま保存される不具合の再発防止。
// step1で特定した再現条件 (本棚が1つも無い状態) を潰す実装と、既存 shelfId:null データの後方互換を固定する。
test.describe('記事エディタ: 本棚ブロックの shelfId 解決 (イシュー#155)', () => {
    // イシュー#636: 端末の本棚データが空でも、起動時に「すべての本」をメモリに置く (js/bookshelf.js _ensureAllShelf)。
    // 以前はこの前提で本棚が1つも無く、本棚ブロックの入れ先が決まらない (shelfId:null) ため追加メニューを無効にしていた。
    // 今は「すべての本」が入れ先になる = shelfId:null のブロックは作られない。その形で固定する。
    test('端末の本棚データが空でも「すべての本」が入れ先になり、本棚ブロックを shelfId:null で作らない', async ({ page }) => {
        const errors = await bootAppNoShelves(page);
        await page.evaluate(() => window.bookshelf.openPublishPagesModal());
        await page.click('#art-new');
        // (a) 本棚ブロックを足せる
        await addBlock(page, 'shelf', 'first');
        const blocks = await getArtBlocks(page);
        expect(blocks.map((b) => b.type)).toEqual(['shelf']);
        // (c) 引き出しに「すべての本」の本が出て、押すとそのブロックに本が表示される
        await expect(page.locator('#art-drawer-list .art-drawer-item').first()).toBeVisible();
        await page.locator('#art-drawer-list .art-drawer-item').first().click();
        await expect(page.locator('.art-shelf-item')).toHaveCount(1);
        // (b) 保存した記事の本棚ブロックの shelfId は null でなく「すべての本」の id
        await flushArtSaveAndRemote(page);
        const ids = await page.evaluate((id) => {
            const article = window.bookshelf.publishArticleStore.get(id);
            const all = window.bookshelf.bookshelfManager.getBookshelves().find((s) => s.isSpecial);
            return {
                shelfId: article.blocks.find((b) => b.type === 'shelf').shelfId,
                allId: all ? all.internalId : null,
                storageAllId: window.bookshelf.bookshelfManager.getAllInternalId() || null
            };
        }, await getArtEditingId(page));
        expect(ids.shelfId).not.toBeNull();
        expect(ids.shelfId).toBe(ids.allId);
        // 保存先の all の id (_storage.allInternalId) を持っている時は、それとも同じ
        if (ids.storageAllId) expect(ids.storageAllId).toBe(ids.allId);
        expect(errors).toEqual([]);
    });

    test('本棚データがある状態では、本棚ブロック追加で shelfId:null が作られない (再発防止・step1の再現条件の裏返し)', async ({ page }) => {
        const errors = await bootApp(page);
        await page.evaluate(() => window.bookshelf.openPublishPagesModal());
        await page.click('#art-new');
        await addBlock(page, 'shelf', 'first');
        await flushArtSaveAndRemote(page);
        const shelfId = await page.evaluate((id) => {
            const article = window.bookshelf.publishArticleStore.get(id);
            return article.blocks.find(b => b.type === 'shelf').shelfId;
        }, await getArtEditingId(page));
        expect(shelfId).not.toBeNull();
        expect(errors).toEqual([]);
    });

    test('sourceShelfId が削除済み本棚を指していても、新規本棚ブロックは all 本棚へ自動補正される (自己修復 _artResolveSourceShelfId)', async ({ page }) => {
        const errors = await bootApp(page);
        await page.evaluate(() => window.bookshelf.openPublishPagesModal());
        await page.click('#art-new');
        // 存在しない本棚IDを sourceShelfId に注入 (削除済み本棚を指していた状況を模す)
        await setArtDraftField(page, 'sourceShelfId', 'deleted-shelf-xyz');
        await addBlock(page, 'shelf', 'first');
        const shelfId = (await getArtBlocks(page)).find(b => b.type === 'shelf').shelfId;
        expect(shelfId).toBe('fixall001'); // fixtureのisSpecial本棚(すべての本)へ補正される
        expect(errors).toEqual([]);
    });

    test('既存の shelfId:null データ (旧・異常データ) を読み込んでもエディタ描画が完走し「未選択の本棚」と表示される', async ({ page }) => {
        const legacyArticle = {
            id: 'art-legacy-null', slug: 'legacy-null', publicId: 'legacyNull01',
            title: '旧データ', tags: [],
            blocks: [
                { id: 'blk-shelf-null', type: 'shelf', shelfId: null, items: [] },
                { id: 'blk-text', type: 'text', markdown: 'ab' }
            ],
            theme: { layout: 'book-a-shelf-a', color: 'aqua-white' }, sourceShelfId: null, published: false,
            createdAt: 1, updatedAt: 1, lastBuiltAt: null
        };
        const errors = await bootApp(page, { articles: [legacyArticle] });
        await page.evaluate(() => window.bookshelf.openPublishPagesModal());
        await page.locator('#art-list [data-act="edit"]').first().click();
        await expect(page.locator('#art-edit-view')).toBeVisible();
        await expect(page.locator('.art-block-shelf.is-shelf-missing')).toHaveText('未選択の本棚');
        expect(errors).toEqual([]);
    });

    test('既存の shelfId:null データでもプレビュー生成が完走する (回帰テスト・#155 step2実測の固定)', async ({ page }) => {
        const legacyArticle = {
            id: 'art-legacy-null2', slug: 'legacy-null2', publicId: 'legacyNull02',
            title: '旧データ2', tags: [],
            blocks: [
                { id: 'blk-shelf-null', type: 'shelf', shelfId: null, items: [] },
                { id: 'blk-text', type: 'text', markdown: 'ab' }
            ],
            theme: { layout: 'book-a-shelf-a', color: 'aqua-white' }, sourceShelfId: null, published: false,
            createdAt: 1, updatedAt: 1, lastBuiltAt: null
        };
        const errors = await bootApp(page, { articles: [legacyArticle] });
        await page.evaluate(() => window.bookshelf.openPublishPagesModal());
        await page.locator('#art-list [data-act="edit"]').first().click();
        await openPreview(page);
        // イシュー#161: 進捗表示はiframe srcdoc非依存(親DOM #pp-preview-progress)になったため、
        // 完了判定もそちらのhiddenを見る。
        await page.waitForFunction(() => {
            const el = document.getElementById('pp-preview-progress');
            return el ? el.hidden : true;
        }, { timeout: 10000 });
        await expect(page.locator('#pp-preview-stall')).toBeHidden();
        const html = await page.locator('#pp-preview-frame').evaluate((el) => el.srcdoc);
        expect(html).toContain('class="blk blk-shelf"><div class="shelf"></div>');
        expect(errors).toEqual([]);
    });
});

// イシュー#166: FAB廃止によりシートを開く入口は本棚ブロックの追加ボタン(.art-shelf-add)に一本化。
test.describe('記事エディタ: ボトムシート・本棚ブロックの追加ボタン経由 (900px以下限定・イシュー#166)', () => {
    test.use({ viewport: { width: 390, height: 844 }, hasTouch: true });

    test('本棚ブロックの追加ボタンで本の引き出しシートを開閉でき、本を追加でき、ヘッダーの公開ボタンからも公開できる', async ({ page }) => {
        const errors = await bootApp(page);
        await page.evaluate(() => window.bookshelf.openPublishPagesModal());
        await page.click('#art-new');
        await page.fill('#art-title', 'ボトムシートテスト記事');
        await addBlock(page, 'shelf', 'first');

        // X3(イシュー#529・A-c): 本棚ブロックを足すと引き出しが自動で開く(完了を押すまで閉じない)。
        // シートは既に開いているため、本は画面内でクリックできる (transform transition 0.25s待つ)。
        await expect(page.locator('#art-drawer')).toHaveClass(/is-open/);
        await page.waitForTimeout(400);
        const openBox = await page.locator('#art-drawer-list .art-drawer-item').first().boundingBox();
        expect(openBox.y).toBeGreaterThanOrEqual(0);
        expect(openBox.y).toBeLessThan(844);
        await page.locator('#art-drawer-list .art-drawer-item').first().click();
        const blockCount = (await getArtBlocks(page)).length;
        expect(blockCount).toBe(1);

        // 本棚への個別追加は複数冊を続けて選べる設計のため、選択後もシートは自動で閉じない。この状態のまま
        // Esc を押すとシートだけが閉じ、モーダル本体は残ることを確認する (シートは.modalクラスを持たないため
        // 全モーダル共通Escハンドラの誤爆に注意が要る・実装時に発見)。
        await page.keyboard.press('Escape');
        await expect(page.locator('#art-drawer')).not.toHaveClass(/is-open/);
        await expect(page.locator('#publish-pages-modal')).toHaveClass(/show/);
        await page.waitForTimeout(400); // transform transition 0.25s完了を確実に待つ (スクリムのopacity遷移含む)

        // イシュー#268: 全画面編集を「完了」で閉じると編集状態になる。
        // 構成A (イシュー#276・390px): 公開ボタンはヘッダーでなく下部バー (#art-bar-publish) に出る
        await leaveForm(page);
        await expect(page.locator('#art-bar-publish')).toBeVisible();
        await spyOnArtPublish(page);
        await publishViaPanel(page);
        await expect.poll(() => wasArtPublishCalled(page)).toBe(true);
        expect(errors).toEqual([]);
    });
});

test.describe('記事エディタ: 900px超は本の引き出しが初期状態で右側パネル表示 (回帰確認・イシュー#165/#166/#168)', () => {
    test.use({ viewport: { width: 1024, height: 768 } });

    test('FABは存在せず、ヘッダー公開ボタンは表示され (#168でフッター側を撤去し一本化)、本の引き出しは既定で右側パネルとして見える', async ({ page }) => {
        const errors = await bootApp(page);
        await page.evaluate(() => window.bookshelf.openPublishPagesModal());
        await page.click('#art-new');

        // イシュー#166: FABはDOMごと撤去した (非表示ではなく不在)。count() で不在そのものを確認する。
        expect(await page.locator('#art-fab').count()).toBe(0);
        // イシュー#168: フッターの #art-publish を撤去しヘッダー側 (#art-publish-header) に一本化した
        // ため、900px超でも常時表示になる (#165時点は900px以下限定だった)。イシュー#268: 編集状態のヘッダーに出る。
        await page.click('#art-mode-edit');
        await expect(page.locator('.art-hd-publish-group')).toBeVisible();
        await expect(page.locator('#art-publish-header')).toBeVisible();
        expect(await page.locator('#art-publish').count()).toBe(0);
        await addBlock(page, 'shelf', 'first'); // 本の引き出しは本棚の全画面編集で出る
        const sideBox = await page.locator('#art-drawer').boundingBox();
        expect(sideBox.y).toBeGreaterThanOrEqual(0);
        expect(sideBox.y).toBeLessThan(400);
        expect(errors).toEqual([]);
    });
});

test.describe('記事エディタ: 900px超で本の引き出しを畳める・記憶する (イシュー#168・前の形＝artSix=0)', () => {
    test.use({ viewport: { width: 1024, height: 768 } });

    // イシュー#770(#759-1/2): 既定では PC の引き出しは右の列でなく真ん中のシート＝「畳む」は無い。前の形は artSix='0' で残す。
    test('本エリアの常駐ボタンで開く→畳むボタンで閉じる→常駐ボタンで再度開ける', async ({ page }) => {
        const errors = await bootApp(page);
        await page.evaluate(() => localStorage.setItem('bookshelf.flag.artSix', '0'));
        await page.evaluate(() => window.bookshelf.openPublishPagesModal());
        await page.click('#art-new');
        await addBlock(page, 'shelf', 'first');

        // 既定は開いた状態 (localStorage未設定)
        await expect(page.locator('.art-wrap')).not.toHaveClass(/art-drawer-user-collapsed/);
        const openBox = await page.locator('#art-drawer').boundingBox();
        expect(openBox.width).toBeGreaterThan(0);

        // 畳むボタンで畳む
        await page.click('#art-drawer-collapse-btn');
        await expect(page.locator('.art-wrap')).toHaveClass(/art-drawer-user-collapsed/);
        await expect(page.locator('#art-drawer')).toBeHidden();

        // 本エリアの常駐ボタン (本棚ブロックの追加ボタン) で再度開ける
        await page.locator('.art-shelf-add').first().click();
        await expect(page.locator('.art-wrap')).not.toHaveClass(/art-drawer-user-collapsed/);
        await expect(page.locator('#art-drawer')).toBeVisible();
        expect(errors).toEqual([]);
    });

    test('畳んだ状態はlocalStorageに記憶され、エディタを開き直しても畳んだまま', async ({ page }) => {
        const errors = await bootApp(page);
        await page.evaluate(() => localStorage.setItem('bookshelf.flag.artSix', '0'));
        await page.evaluate(() => window.bookshelf.openPublishPagesModal());
        await page.click('#art-new');
        await addBlock(page, 'shelf', 'first');

        await page.click('#art-drawer-collapse-btn');
        await expect(page.locator('.art-wrap')).toHaveClass(/art-drawer-user-collapsed/);
        const stored = await page.evaluate(() => localStorage.getItem('bookshelf_art_drawer_collapsed'));
        expect(stored).toBe('1');

        // 一覧へ戻ってから再度エディタを開き直す (新しい記事)
        await closePublishPanelIfOpen(page);
        await goBack(page);
        await page.click('#art-new');
        await expect(page.locator('.art-wrap')).toHaveClass(/art-drawer-user-collapsed/);
        await expect(page.locator('#art-drawer')).toBeHidden();
        expect(errors).toEqual([]);
    });
});

// イシュー#770(#759-1/2・決め5の(a)): 既定(新しい形)の PC 1024。右の列も「畳む」も無く、本エリアの常駐ボタンで真ん中のシートが開く。
test.describe('記事エディタ: 900px超の本の引き出しは真ん中のシート (イシュー#770・#759-1/2)', () => {
    test.use({ viewport: { width: 1024, height: 768 } });

    test('本エリアの常駐ボタンで開く→×で閉じる→常駐ボタンで再度開ける(畳むボタンは無い)', async ({ page }) => {
        const errors = await bootApp(page);
        await page.evaluate(() => window.bookshelf.openPublishPagesModal());
        await page.click('#art-new');
        await addBlock(page, 'shelf', 'first');
        // 本棚ブロックを足すとシートが開く
        await expect(page.locator('#art-drawer')).toHaveClass(/is-open/);
        await expect(page.locator('#art-drawer-collapse-btn')).toBeHidden();
        await closeArtSheet(page);
        await expect(page.locator('#art-drawer')).not.toHaveClass(/is-open/);
        await expect(page.locator('#art-drawer')).toBeHidden();
        await openArtSheet(page);
        await expect(page.locator('#art-drawer')).toHaveClass(/is-open/);
        await expect(page.locator('#art-drawer')).toBeVisible();
        expect(errors).toEqual([]);
    });

    test('前に畳んだ記憶(bookshelf_art_drawer_collapsed=1)があっても、本棚ブロックを足すとシートが開く', async ({ page }) => {
        const errors = await bootApp(page);
        await page.evaluate(() => localStorage.setItem('bookshelf_art_drawer_collapsed', '1'));
        await page.evaluate(() => window.bookshelf.openPublishPagesModal());
        await page.click('#art-new');
        await addBlock(page, 'shelf', 'first');
        await expect(page.locator('#art-drawer')).toHaveClass(/is-open/);
        await expect(page.locator('#art-drawer')).toBeVisible();
        expect(errors).toEqual([]);
    });
});

test.describe('記事エディタ: 狭い画面は#166のボトムシートのまま (回帰確認・イシュー#168)', () => {
    test.use({ viewport: { width: 390, height: 844 }, hasTouch: true });

    test('900px以下ではart-drawer-collapse-btnは非表示、閉じるのは従来どおり×とスクリム', async ({ page }) => {
        const errors = await bootApp(page);
        await page.evaluate(() => window.bookshelf.openPublishPagesModal());
        await page.click('#art-new');
        await addBlock(page, 'shelf', 'first');

        await expect(page.locator('#art-drawer-collapse-btn')).toBeHidden();
        // X3(イシュー#529・A-c): 引き出しは自動で開くため、.art-shelf-addでの手動オープンは不要
        // (クリックしてもscrimに遮られる)。既に開いている状態から×で閉じるのを確認する。
        await expect(page.locator('#art-drawer')).toHaveClass(/is-open/);
        await page.click('#art-sheet-close');
        await expect(page.locator('#art-drawer')).not.toHaveClass(/is-open/);
        // 900px以下では art-drawer-user-collapsed は付かない (常にボトムシートの開閉のみ)
        await expect(page.locator('.art-wrap')).not.toHaveClass(/art-drawer-user-collapsed/);
        expect(errors).toEqual([]);
    });
});

// イシュー#166: ブロック内ボタンからの3経路(本単体差し替え/まとめて追加/本棚個別追加)と
// 対象ブロック明示・自動クローズ維持を確認する。
test.describe('記事エディタ: ブロック内ボタンからの本追加3経路 (イシュー#166)', () => {
    test.use({ viewport: { width: 390, height: 844 }, hasTouch: true });

    test('本単体ブロックの差し替えボタン: シートが開き対象が明示され、選ぶと自動で閉じる', async ({ page }) => {
        const errors = await bootApp(page);
        await page.evaluate(() => window.bookshelf.openPublishPagesModal());
        await page.click('#art-new');
        // X3(イシュー#528): 「本」単体ブロックの新規追加入口はシートから無くなったが、既存データ
        // (type:'book'・asin未選択の待ち状態)の描画・機能は後方互換で残している。直接注入して全画面編集を開く。
        await page.evaluate(() => {
            const bs = window.bookshelf;
            bs._artDraft.blocks = [{ id: 'char-legacy-book-0', type: 'book', asin: null, show: { shortMemo: false, longMemo: false, rating: false } }];
            bs._artRenderBlocks();
            bs._artEditBlock('char-legacy-book-0');
        });

        // イシュー#770 ② artBookBlock (#767-a): 全画面「本を編集」の入口は本の下の1つのボタン (.art-fs-add) だけ
        // (前の形＝バー内アイコン+空状態ボタンの2箇所は art-book-block-pick.spec の '0' の件で見ている)
        expect(await page.locator('.art-book-pick').count()).toBe(1);
        await expect(page.locator('.art-fs-add.art-book-pick')).toHaveText('本を選ぶ（本棚・リストから選ぶ）');
        const closedBox = await page.locator('#art-drawer-list .art-drawer-item').first().boundingBox();
        expect(closedBox.y).toBeGreaterThanOrEqual(844);

        await page.locator('.art-book-pick').first().click();
        await expect(page.locator('#art-drawer')).toHaveClass(/is-open/);
        // シート側に対象ブロックが明示される (Nielsen #1 可視性)
        await expect(page.locator('#art-drawer-target-hint')).toContainText('差し替え対象');
        await expect(page.locator('#art-drawer-target-hint')).toContainText('本ブロック');

        await page.waitForTimeout(400);
        await page.locator('#art-drawer-list .art-drawer-item').first().click();
        // イシュー#165の自動クローズ挙動を維持: 1冊選べば操作完結なので自動で閉じる
        await expect(page.locator('#art-drawer')).not.toHaveClass(/is-open/);
        const asin = (await getArtBlocks(page))[0].asin;
        expect(asin).toBeTruthy();
        expect(errors).toEqual([]);
    });

    test('本棚ブロックの「まとめて追加」: シートが開き対象が明示され、追加後は自動で閉じる', async ({ page }) => {
        const errors = await bootApp(page);
        await page.evaluate(() => window.bookshelf.openPublishPagesModal());
        await page.click('#art-new');
        await addBlock(page, 'shelf', 'first');

        // X3(イシュー#529・A-c): 引き出しは自動で開くため、.art-shelf-addでの手動オープンは不要
        await expect(page.locator('#art-drawer')).toHaveClass(/is-open/);
        // イシュー#530(2・案i): 全画面編集中は「追加先: ...（本棚ブロックN）」の行を消し、
        // 「このブロックにN冊」だけにした
        await expect(page.locator('#art-drawer-target-hint')).toContainText('このブロックに0冊');
        await page.waitForTimeout(400);

        await page.locator('#art-drawer-add-all').click();
        // X3(イシュー#529・A-c): 完了を押すまで閉じないため、「まとめて追加」後も開いたまま
        // (旧イシュー#165の自動クローズは#529で廃止した)
        await expect(page.locator('#art-drawer')).toHaveClass(/is-open/);
        const itemCount = ((await getArtBlocks(page))[0].items || []).length;
        expect(itemCount).toBeGreaterThan(0);
        expect(errors).toEqual([]);
    });

    test('本棚ブロックの個別追加: シートが開き対象が明示され、選んでも開いたまま (複数冊追加用途)', async ({ page }) => {
        const errors = await bootApp(page);
        await page.evaluate(() => window.bookshelf.openPublishPagesModal());
        await page.click('#art-new');
        await addBlock(page, 'shelf', 'first');

        // X3(イシュー#529・A-c): 引き出しは自動で開くため、.art-shelf-addでの手動オープンは不要
        await expect(page.locator('#art-drawer')).toHaveClass(/is-open/);
        await page.waitForTimeout(400);

        await page.locator('#art-drawer-list .art-drawer-item').first().click();
        // 意図的に開いたまま (複数冊を続けて選ぶ用途)
        await expect(page.locator('#art-drawer')).toHaveClass(/is-open/);
        const itemCount = ((await getArtBlocks(page))[0].items || []).length;
        expect(itemCount).toBe(1);
        expect(errors).toEqual([]);
    });
});

// イシュー#168で本棚名テキストを撤去、イシュー#170でアイコンも撤去 (ハヘロ「アイコンを持つ必要
// あるだろうか」)。撤去後も対象ブロックの明示 (.is-add-target / 引き出し側ヒント) が独立して機能し
// 続けることを確認する (アイコン/テキストは対象明示の主手段ではなかった、という #169/#170 step1 の
// 実測結果。②判断: 代替表示は追加しない)。
test.describe('記事エディタ: 本棚ブロックのアイコン・本棚名テキスト撤去後も追加先が分かる (イシュー#168/#170)', () => {
    test('アイコン・本棚名テキストともDOMに無いが、.is-add-target/引き出しヒントで対象ブロックが分かる', async ({ page }) => {
        const errors = await bootApp(page);
        await page.evaluate(() => window.bookshelf.openPublishPagesModal());
        await page.click('#art-new');
        await addBlock(page, 'shelf', 'first');

        const blockA = page.locator('.art-block').nth(0);
        // 本棚名のテキスト表示は撤去済み (#168「名前出るのいらなくない？」)
        expect(await blockA.locator('.art-block-shelf-path').count()).toBe(0);
        // アイコンも撤去済み (#170「本棚アイコンを持つ必要あるだろうか」)
        expect(await blockA.locator('.art-block-shelf-icon').count()).toBe(0);

        // 対象ブロックの明示はアイコン/テキストに依存せず機能する (.is-add-target ハイライト)
        await expect(blockA).toHaveClass(/is-add-target/);
        // 引き出し側ヒントも同様に機能する (#133 のヒント文言)。イシュー#530(2・案i)で全画面編集中は
        // 「追加先: ...」の行を消し「このブロックにN冊」だけにした
        await expect(page.locator('#art-drawer-target-hint')).toContainText('このブロックに0冊');

        // 2つ目のブロックを作ってもアイコン/テキストは出ず、対象切替は引き続き機能する
        await addBlock(page, 'shelf', 'last');
        const blockB = page.locator('.art-block').nth(1);
        expect(await blockB.locator('.art-block-shelf-path').count()).toBe(0);
        expect(await blockB.locator('.art-block-shelf-icon').count()).toBe(0);
        await expect(blockB).toHaveClass(/is-add-target/);
        await expect(blockA).not.toHaveClass(/is-add-target/);

        expect(errors).toEqual([]);
    });

    // 本棚不在 (未選択/削除済み) 時に警告テキストが残ることは、既存の shelfId:null 回帰テスト
    // (2329行目付近「既存の shelfId:null データ (旧・異常データ) を読み込んでもエディタ描画が完走し
    // 「未選択の本棚」と表示される」) が .art-block-shelf.is-shelf-missing のテキストとして
    // 既に検証済み (イシュー#155)。この警告は識別用装飾と別物のため#170のアイコン/テキスト撤去の
    // 対象外 (js/bookshelf.js _artRenderShelfBlock 参照)。ここでの重複追加は行わない。
});

// イシュー#268: 旧フォームのブロック操作バー (グリップ/複製/削除) と本棚の行ドラッグ・一括選択は廃止。
// ブロックの並び替え・削除はキャンバスの ⋯ (#art-blk-menu)、本棚の本の並び替えは全画面の ↑↓ で行う。
test.describe('記事エディタ: 見たまま編集の並び替え・削除 (イシュー#268)', () => {
    test('キャンバスの ⋯ メニューでブロックを下へ移動・削除できる', async ({ page }) => {
        const errors = await bootApp(page);
        await page.evaluate(() => window.bookshelf.openPublishPagesModal());
        await page.click('#art-new');
        await addBlock(page, 'text', 'last');
        await fillTextBlock(page, '最初の文章');
        await addBlock(page, 'shelf', 'last');
        await leaveForm(page);
        const types = async () => (await getArtBlocks(page)).map(b => b.type).join(',');
        await expect.poll(types).toBe('text,shelf');
        await canvas(page).locator('.art-cv-more[data-blk-idx="0"]').click();
        await page.locator('#art-blk-menu [data-blk-act="down"]').click();
        await expect.poll(types).toBe('shelf,text');
        await canvas(page).locator('.art-cv-more[data-blk-idx="0"]').click();
        await page.locator('#art-blk-menu [data-blk-act="delete"]').click();
        if (await page.locator('.cfm-ok').count()) await page.click('.cfm-ok');
        await expect.poll(types).toBe('text');
        expect(errors).toEqual([]);
    });

    test('本棚の全画面編集で ↓ を押すと本の順番が入れ替わる', async ({ page }) => {
        const errors = await bootApp(page);
        await page.evaluate(() => window.bookshelf.openPublishPagesModal());
        await page.click('#art-new');
        await addBlock(page, 'shelf', 'first');
        await ensureDrawerSheetOpen(page);
        await page.locator('#art-drawer-list .art-drawer-item').nth(0).click();
        await page.locator('#art-drawer-list .art-drawer-item').nth(1).click();
        await closeDrawerSheetIfOpen(page);
        const rows = page.locator('.art-block.is-fs-target .art-fs-row');
        await expect(rows).toHaveCount(2);
        const ids = () => rows.evaluateAll(els => els.map(e => e.dataset.itemId).join(','));
        const [a, b] = (await ids()).split(',');
        await rows.first().locator('.art-fs-down').click();
        await expect.poll(ids).toBe(`${b},${a}`);
        expect(errors).toEqual([]);
    });
});

// イシュー#275: 新規記事はキャンバス先頭のh1が空(高さ0px)で、編集状態でもヘッダー#art-titleが
// 隠される/押せない幅があり、タイトルを入れる場所が無かった(#268での後退)。
// 空タイトルのh1にプレースホルダ「タイトルを入力」を出し、そこからその場入力できることをスマホ/PC両幅で確認する。
test.describe('記事エディタ: 新規記事のタイトル入口 (イシュー#275)', () => {
    for (const vp of [{ width: 390, height: 844 }, { width: 1280, height: 900 }]) {
        test(`${vp.width}x${vp.height}: キャンバスのプレースホルダh1からタイトルを入力でき、公開前チェックがタイトル必須で止まらない`, async ({ page }) => {
            await page.setViewportSize(vp);
            const errors = await bootApp(page);
            await page.evaluate(() => window.bookshelf.openPublishPagesModal());
            await page.click('#art-new');
            await page.locator('#art-mode-edit').click();
            await expect(page.locator('#art-edit-view')).toHaveAttribute('data-art-mode', 'edit');

            // (1) タイトル空の新規記事: キャンバスのh1はプレースホルダで高さを持ち、クリックできる
            const h1 = canvas(page).locator('.article > h1').first();
            await expect.poll(async () => (await h1.boundingBox())?.height ?? 0).toBeGreaterThan(0);
            await expect(h1).toHaveClass(/art-cv-h1-ph/);

            // (2) 否定チェック (②指摘): 空タイトルのまま閲覧状態に戻すと、プレースホルダ文字はキャンバスに出ない
            //     (公開ページには存在しない状態のため・#268の1px一致を閲覧状態では崩さない設計)
            await clickDone(page);
            await expect(page.locator('#art-edit-view')).toHaveAttribute('data-art-mode', 'view');
            await expect(canvas(page).locator('.article > h1')).toHaveText('');
            await expect(canvas(page).locator('.article > h1.art-cv-h1-ph')).toHaveCount(0);

            // (3) 編集へ戻り、h1を実クリックしてその場入力でタイトルを打つ
            await page.locator('#art-mode-edit').click();
            await expect(page.locator('#art-edit-view')).toHaveAttribute('data-art-mode', 'edit');
            await h1.click();
            const inlineTitle = canvas(page).locator('.art-cv-title');
            await expect(inlineTitle).toBeVisible();
            await inlineTitle.fill('わたしを構成する10冊');
            await inlineTitle.press('Tab');
            await expect.poll(() => page.locator('#art-title').inputValue()).toBe('わたしを構成する10冊');

            // (4) ＋で文章ブロックを追加
            await addBlock(page, 'text', 'last');
            await fillTextBlock(page, '本文です。');

            // (5) 公開パネルを開くと、公開前チェックのタイトル行が ok で「タイトルがありません」は出ない
            await openPublishPanel(page);
            const titleRow = page.locator('#art-pub-check-list [data-check="title"]');
            await expect(titleRow).toHaveClass(/is-ok/);
            await expect(titleRow).not.toContainText('タイトルがありません');

            expect(errors).toEqual([]);
        });
    }
});

// イシュー#168: フッター (.pp-edit-actions) の「崩れ」を #166 の数値項目 (はみ出し・横スクロール) に
// 加えて、折り返し行の内容・矩形交差・内容あふれ・pp-page-ops内部の分裂まで検出する。
// イシュー#230: フッターを撤去しヘッダー1行 (戻る/タイトル+保存状態/プレビュー/公開する/⋯) へ。旧フッター崩れ検出 (#168) を
// ヘッダーの崩れ検出に置き換える: 操作ボタン4つが同じ行 (縦中心の差 < 4px) に並び、画面の右へはみ出さない。
test.describe('記事エディタ: ヘッダー1行の崩れ検出 (イシュー#230・旧フッター崩れ検出 #168 の置き換え)', () => {
    for (const vp of [
        { width: 390, height: 844 }, { width: 430, height: 932 }, { width: 600, height: 1080 },
        { width: 768, height: 1024 }, { width: 1024, height: 768 }, { width: 1080, height: 1920 },
    ]) {
        test(`${vp.width}x${vp.height}: 閲覧/編集どちらの状態でもヘッダーの操作ボタンが1行に並び、はみ出さない`, async ({ page }) => {
            await page.setViewportSize(vp);
            const errors = await bootApp(page);
            await page.evaluate(() => window.bookshelf.openPublishPagesModal());
            await page.click('#art-new');
            await page.fill('#art-title', 'ヘッダー確認');
            await flushArtSave(page);
            await expect(page.locator('#art-page-ops')).toBeVisible();
            await expect(page.locator('.pp-edit-actions')).toHaveCount(0);
            // イシュー#268: 閲覧状態 (戻る/編集/⋯) は常に1行。
            // 構成A (イシュー#276・②決裁2026-10-12): 編集状態は600px以下だと見た目/公開/完了が
            // 下部バーへ移り、ヘッダーは戻る/⋯だけになる (600px超は従来どおりヘッダーに並ぶ)。
            const measure = (ids) => page.evaluate((ids) => {
                const rs = ids.map(id => document.getElementById(id).getBoundingClientRect());
                const cy = rs.map(r => (r.top + r.bottom) / 2);
                return { hidden: rs.filter(r => r.width === 0).length, cyRange: Math.max(...cy) - Math.min(...cy), maxRight: Math.max(...rs.map(r => r.right)), vw: window.innerWidth };
            }, ids);
            const isCompact = vp.width <= 600;
            for (const [mode, ids] of [
                ['view', ['art-back', 'art-mode-edit', 'art-more-btn']],
                ['edit', isCompact ? ['art-back', 'art-more-btn'] : ['art-back', 'art-look-btn', 'art-publish-header', 'art-mode-done', 'art-more-btn']],
            ]) {
                if (mode === 'edit') await page.click('#art-mode-edit');
                await expect(page.locator('#art-edit-view')).toHaveAttribute('data-art-mode', mode);
                const m = await measure(ids);
                expect(m.hidden, mode).toBe(0);
                expect(m.cyRange, mode).toBeLessThan(4);
                expect(m.maxRight, mode).toBeLessThanOrEqual(m.vw);
            }
            // 構成A (イシュー#279: 「追加」撤去で3項目に): 600px以下の下部バー3項目も1行に並び、各44px以上・画面内に収まる
            if (isCompact) {
                const barIds = ['art-bar-look', 'art-bar-publish', 'art-bar-done'];
                const m = await measure(barIds);
                expect(m.hidden, 'bottom-bar').toBe(0);
                expect(m.cyRange, 'bottom-bar').toBeLessThan(4);
                expect(m.maxRight, 'bottom-bar').toBeLessThanOrEqual(m.vw);
                const sizes = await page.evaluate((ids) => ids.map(id => {
                    const r = document.getElementById(id).getBoundingClientRect();
                    return { id, w: r.width, h: r.height };
                }), barIds);
                for (const s of sizes) {
                    expect(s.h, `${s.id} height`).toBeGreaterThanOrEqual(44);
                    expect(s.w, `${s.id} width`).toBeGreaterThanOrEqual(44);
                }
            }
            expect(errors).toEqual([]);
        });
    }
});

// イシュー#276 (すぐ直す5件): D・U1・K-B・C・K。詳細は 15_記事エディタ_スマホUX分析_20261012.md §3・§7。
test.describe('記事エディタ: ブロック削除のUndoトースト (D・イシュー#276)', () => {
    test('ブロックを削除すると約5秒の「元に戻す」付きトーストが出て、押すと同じ位置に復元する', async ({ page }) => {
        const errors = await bootApp(page);
        await page.evaluate(() => window.bookshelf.openPublishPagesModal());
        await page.click('#art-new');
        await addBlock(page, 'text', 'last');
        await fillTextBlock(page, '最初の文章');
        await addBlock(page, 'shelf', 'last');
        await leaveForm(page);
        const types = async () => (await getArtBlocks(page)).map(b => b.type).join(',');
        await expect.poll(types).toBe('text,shelf');

        // 先頭 (text) を削除
        await canvas(page).locator('.art-cv-more[data-blk-idx="0"]').click();
        await page.locator('#art-blk-menu [data-blk-act="delete"]').click();
        await expect.poll(types).toBe('shelf');
        const undoBtn = page.locator('.toast .toast-action');
        await expect(undoBtn).toBeVisible();
        await expect(undoBtn).toHaveText('元に戻す');
        await undoBtn.click();
        // 同じ位置 (先頭) に戻る
        await expect.poll(types).toBe('text,shelf');
        expect(errors).toEqual([]);
    });
});

test.describe('記事エディタ: キーボード自動スクロール (K-B・イシュー#276)', () => {
    test.use({ viewport: { width: 390, height: 844 }, hasTouch: true });

    test('visualViewport が縮む (キーボード表示) と、一番下の本の短文メモ欄の下端が可視域より8px以上内側に入る (②差し戻し2026-10-12・#277実測)', async ({ page }) => {
        // 実キーボードは headless で開かないため、差し替え可能な visualViewport を仕込んで resize を模す。
        // _artBindViewportScroll はエディタ初回表示時に window.visualViewport を1度だけ捕まえるため、
        // bootApp (page.goto) より前に仕込む必要がある。
        await page.addInitScript(() => {
            class FakeVisualViewport extends EventTarget {
                constructor() { super(); this.height = window.innerHeight; this.offsetTop = 0; this.width = window.innerWidth; }
            }
            Object.defineProperty(window, 'visualViewport', { value: new FakeVisualViewport(), configurable: true });
        });
        const errors = await bootApp(page);
        await page.evaluate(() => window.bookshelf.openPublishPagesModal());
        await page.click('#art-new');
        await addBlock(page, 'shelf', 'first');
        // 複数冊入れて「一番下の本」が実際にスクロールしないと見えない状態を作る (②指示どおり)
        await ensureDrawerSheetOpen(page);
        const items = page.locator('#art-drawer-list .art-drawer-item');
        const n = Math.min(5, await items.count());
        for (let i = 0; i < n; i++) await items.nth(i).click();
        await closeDrawerSheetIfOpen(page);

        const memoInput = page.locator('.art-fs-memo').last();
        await memoInput.focus();
        // キーボード表示を模す: visualViewport を縮めて resize を発火
        await page.evaluate(() => {
            const vv = window.visualViewport;
            vv.height = Math.round(window.innerHeight * 0.5);
            vv.dispatchEvent(new Event('resize'));
        });
        // focusin側の複数回試行(50/250/450ms)が収束するのを待つ
        await expect.poll(() => page.evaluate(() => {
            const el = document.activeElement;
            const vv = window.visualViewport;
            const rect = el.getBoundingClientRect();
            return vv.height + vv.offsetTop - rect.bottom; // 可視域下端 - 入力欄下端 = 余白(px)
        }), { timeout: 3000 }).toBeGreaterThanOrEqual(8);
        expect(errors).toEqual([]);
    });
});

test.describe('記事エディタ: 本棚・本の全画面キャンセルの確認 (C・イシュー#276)', () => {
    test.use({ viewport: { width: 390, height: 844 }, hasTouch: true });

    test('変更なしでキャンセルすれば確認は出ない', async ({ page }) => {
        const errors = await bootApp(page);
        await page.evaluate(() => window.bookshelf.openPublishPagesModal());
        await page.click('#art-new');
        await addBlock(page, 'shelf', 'first');
        await page.click('#art-fs-cancel');
        await expect(page.locator('.cfm-overlay')).toHaveCount(0);
        await expect(page.locator('#art-edit-view')).toHaveAttribute('data-art-mode', 'edit');
        expect(errors).toEqual([]);
    });

    test('本を追加してからキャンセルすると確認が出る。「編集を続ける」で変更は残り、「変更を破棄」で破棄される', async ({ page }) => {
        const errors = await bootApp(page);
        await page.evaluate(() => window.bookshelf.openPublishPagesModal());
        await page.click('#art-new');
        await addBlock(page, 'shelf', 'first'); // form モードで開始 (スナップショット = 空の棚)
        await ensureDrawerSheetOpen(page);
        await page.locator('#art-drawer-list .art-drawer-item').first().click();
        await closeDrawerSheetIfOpen(page);
        await expect(page.locator('.art-block.is-fs-target .art-fs-row')).toHaveCount(1);

        await page.click('#art-fs-cancel');
        await expect(page.locator('.cfm-overlay')).toBeVisible();
        await expect(page.locator('.cfm-title')).toHaveText('変更を破棄しますか？');

        // 「編集を続ける」→ 閉じずに変更は残る
        await page.click('.cfm-cancel');
        await expect(page.locator('.cfm-overlay')).toHaveCount(0);
        await expect(page.locator('#art-edit-view')).toHaveAttribute('data-art-mode', 'form');
        await expect(page.locator('.art-block.is-fs-target .art-fs-row')).toHaveCount(1);

        // もう一度キャンセル→「変更を破棄」→ 開いた時点 (0冊) へ戻る
        await page.click('#art-fs-cancel');
        await page.click('.cfm-ok');
        await expect(page.locator('.cfm-overlay')).toHaveCount(0);
        await expect(page.locator('#art-edit-view')).toHaveAttribute('data-art-mode', 'edit');
        const itemCount = ((await getArtBlocks(page))[0].items || []).length;
        expect(itemCount).toBe(0);
        expect(errors).toEqual([]);
    });
});

test.describe('記事エディタ: 本の追加ピッカーで追加済の本に印 (K・イシュー#276)', () => {
    test.use({ viewport: { width: 390, height: 844 }, hasTouch: true });

    test('対象の棚ブロックに既に入っている本には「追加済」が出る。クリックすれば従来どおり多重配置もできる (ADR-058 §11.1)', async ({ page }) => {
        const errors = await bootApp(page);
        await page.evaluate(() => window.bookshelf.openPublishPagesModal());
        await page.click('#art-new');
        await addBlock(page, 'shelf', 'first');
        await ensureDrawerSheetOpen(page);
        const firstItem = page.locator('#art-drawer-list .art-drawer-item').first();
        const asin = await firstItem.getAttribute('data-asin');
        await firstItem.click(); // 1冊追加 (シェルフ追加は自動クローズしない)
        const addedRow = page.locator(`#art-drawer-list .art-drawer-item[data-asin="${asin}"]`);
        await expect(addedRow).toHaveClass(/is-added/);
        await expect(addedRow.locator('.art-drawer-item-added')).toHaveText('追加済');
        // 他の本 (未追加) には印が付かない
        const otherRow = page.locator('#art-drawer-list .art-drawer-item').nth(1);
        await expect(otherRow).not.toHaveClass(/is-added/);
        // 印が付いていてもクリックは禁じない=同じ本の多重配置 (既存仕様) を壊さない
        const beforeCount = (await getArtBlocks(page))[0].items.length;
        await addedRow.click();
        const afterCount = (await getArtBlocks(page))[0].items.length;
        expect(afterCount).toBe(beforeCount + 1);
        expect(errors).toEqual([]);
    });
});

// イシュー#430 (③step3): 記事によらない公開の設定(公開名義・アフィリエイト)の保存が経路を通して
// 動くことを確かめる。本棚トップの配色の保存経路は同ファイル内「本棚トップの配色」テストで既に検証済み。
// アフィリエイト欄は GitHub 公開先ならプラン不問で表示される(_reflectAffiliateField)ため、
// その設定で開く(Plus契約のモック構築を避ける)。
test.describe('公開の設定: 保存が経路を通して動く (イシュー#430)', () => {
    test('公開名義・アフィリエイトIDを入力すると userData.settings に保存される', async ({ page }) => {
        const errors = [];
        page.on('console', (msg) => { if (msg.type() === 'error') errors.push(msg.text()); });
        page.on('pageerror', (err) => errors.push(String(err)));
        await page.addInitScript(([u, l]) => {
            localStorage.setItem('virtualBookshelf_userData', u);
            localStorage.setItem('virtualBookshelf_library', l);
            localStorage.setItem('bookshelf_sync', JSON.stringify({ method: 'local', publish: { target: 'github', owner: 'tester', repo: 'bookshelf-public' } }));
            localStorage.setItem('bookshelf.flag.pushGithub', '0'); // 今の道を見る (#973 で GitHub の既定が push の道になった)
        }, [fixtureUserData, fixtureLibrary]);
        await page.goto('index.html');
        await page.waitForFunction(() => window.bookshelf && window.bookshelf.userData);
        // イシュー#442: 公開名義・アフィリエイトIDは #/publish/settings (旧 #publish-section) へ移設済み(ADR-145)
        await page.evaluate(() => window.bookshelf.openPublishSettingsModal());
        await expect(page.locator('#publish-affiliate')).toBeVisible();

        await page.fill('#setting-public-name', 'E2Eテスト名義');
        await page.locator('#setting-public-name').blur();
        await page.fill('#setting-affiliate-id', 'mytag-22');
        await page.locator('#setting-affiliate-id').blur();

        await expect.poll(() => page.evaluate(() => (window.bookshelf.userData.settings || {}).publicDisplayName)).toBe('E2Eテスト名義');
        await expect.poll(() => page.evaluate(() => (window.bookshelf.userData.settings || {}).affiliateId)).toBe('mytag-22');
        expect(errors).toEqual([]);
    });
});

// イシュー#468 (②指示a): ストアに無いidで #/publish/<id> を開いた時 (直リンク・保存前の再読込・既に
// 削除済み等) に白画面や例外にせず #/publish へ replace して一覧を出すことを確認する。
test.describe('#/publish/<id> にストアに無いidで着地した時の挙動 (イシュー#468)', () => {
    // URLの段はスマホ幅限定(_modalHistPush内のmobile判定、既存仕様・イシュー#284 L12297と同じ条件)。
    // PC幅では段を履歴に積まないため route も変わらない(brief/②承認の対象はスマホの戻る網羅マトリクス)
    test.use({ viewport: { width: 390, height: 844 }, hasTouch: true });

    test('直リンクでストアに無いidを開く → #/publish へ replace され一覧が表示される。例外は出ない', async ({ page }) => {
        const errors = await bootApp(page);
        await page.goto('index.html#/publish/does-not-exist-xyz');
        await page.waitForFunction(() => window.bookshelf && window.bookshelf.userData);
        await expect(page.locator('#publish-pages-modal')).toHaveClass(/show/);
        await expect(page.locator('#art-list-view')).toBeVisible();
        await expect.poll(() => page.evaluate(() => location.hash)).toBe('#/publish');
        expect(errors).toEqual([]);
    });

    test('新規記事(仮id)を保存せずにいる間は #/publish/<仮id> のまま、exists判定でストアに無いことが分かる', async ({ page }) => {
        // (保存前の再読込・閉じた後の進むボタンの前提条件を確認: 仮idはURLに乗るがストアには登録されない)
        const errors = await bootApp(page);
        await page.evaluate(() => window.bookshelf.openPublishPagesModal());
        await openArtEditor(page, null);
        const pendingHash = await page.evaluate(() => location.hash);
        expect(pendingHash).toMatch(/^#\/publish\//);
        expect(pendingHash).not.toBe('#/publish');
        const existsInStore = await page.evaluate(() => {
            const id = location.hash.split('/').pop();
            return !!window.bookshelf.publishArticleStore.get(id);
        });
        expect(existsInStore, '仮idは保存前はストアに無い(②承認案2)').toBe(false);
        expect(errors).toEqual([]);
    });
});
