// UI再設計 P1→P5 (ナビ再編, ADR-047) の回帰テスト
//  - 左ペインは PC/モバイル 共通構成。上段=公開/プラグイン、その下に検索/設定 (P5)
//  - PC のフッターは廃止 (#mobile-bottom-nav は PC で非表示)。モバイルのみ残す
//  - ブランド (アプリ名) クリックでホームへ遷移
//  - 下部ナビ (モバイル) の現在地ハイライト (.is-active) を配線
//  - 「プラグイン」ボタンは設定のプラグイン節を開く (P3 で専用ページへ)
import { test, expect } from './helpers/test-base.js';
import { navigateHome } from './helpers/nav.js';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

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
    await page.waitForFunction(() => window.bookshelf && window.bookshelf.userData && (window.bookshelf.books || []).length > 0);
    await page.evaluate(() => { window.bookshelf.saveUserData = async () => {}; });
    return errors;
}

test('P5: 左ペインは 公開 + 検索/設定 (撤去要素は無い)', async ({ page }) => {
    const errors = await bootApp(page);
    await expect(page.locator('#sidebar-publish')).toBeVisible();
    // プラグインは設定内のみ (2026-07-28 降格。導入経路が上級者向けに絞られたため)
    await expect(page.locator('#sidebar-plugins')).toHaveCount(0);
    // 検索・設定は左ペインに集約 (PC フッター廃止の受け皿)
    await expect(page.locator('#sidebar-search')).toBeVisible();
    await expect(page.locator('#sidebar-settings')).toBeVisible();
    // 撤去された旧要素は DOM から消えている
    await expect(page.locator('#palette-trigger')).toHaveCount(0);
    await expect(page.locator('.sidebar-nav-item[data-nav="home"]')).toHaveCount(0);
    await expect(page.locator('#manage-bookshelves')).toHaveCount(0);
    await expect(page.locator('#open-settings')).toHaveCount(0);
    expect(errors).toEqual([]);
});

test('P5: PC では下部フッターを廃止 (非表示)', async ({ page }) => {
    await bootApp(page); // 既定 viewport = デスクトップ
    // フッター DOM は残る (モバイル用) が PC では CSS で非表示
    await expect(page.locator('#mobile-bottom-nav')).toBeHidden();
});

test('P5: モバイルでは下部フッターが表示され 検索/設定 が揃う', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 800 });
    await bootApp(page);
    const nav = page.locator('#mobile-bottom-nav');
    await expect(nav).toBeVisible();
    await expect(nav.locator('[data-mobile-nav="home"]')).toBeVisible();
    await expect(nav.locator('[data-mobile-nav="search"]')).toBeVisible();
    await expect(nav.locator('[data-mobile-nav="settings"]')).toBeVisible();
});

test('P5: ブランド (アプリ名) クリックでホームへ遷移', async ({ page }) => {
    await bootApp(page);
    // まず本棚を開く (body は app-view-bookshelf)
    await page.evaluate(() => window.bookshelf.switchBookshelf('all'));
    await expect(page.locator('body')).toHaveClass(/app-view-bookshelf/);
    // ブランドをクリック → main (ホーム) ビューへ
    await page.locator('.sidebar-brand').click();
    await expect(page.locator('body')).toHaveClass(/app-view-main/);
});

test('本棚を選び直しても戻る操作の hashchange が握り潰されない (イシュー#104 回帰防止)', async ({ page }) => {
    // switchBookshelf() は router.navigateBookshelf() 経由で hashchange の自己反射を1回だけ
    // 無視する (selfHandled) が、同一 slug への再ナビゲーションでは window.location.hash が
    // 変化せず hashchange 自体が発火しない。この場合フラグを無条件で立てると消費されずに
    // 残留し、次に来る本物の hashchange (戻る/進む) を誤って握り潰していた (②レビュー実測)。
    const errors = await bootApp(page);
    // ①②③ を同一 evaluate 内で同期的に連続実行する。ブラウザの hashchange は非同期
    // (マクロタスク) のため、①のイベントが発火する前に②③まで同期的に進むタイミングでのみ
    // race condition が再現する (page.evaluate を分けて await を挟むと、その間に①の
    // hashchange が先に処理されてしまい再現しない)。
    await page.evaluate(() => {
        window.bookshelf.switchBookshelf('fixshelf'); // ① 本棚 fixshelf を開く
        window.bookshelf.switchBookshelf('fixshelf'); // ② 同じ本棚を選び直す (同一ID呼び出し)
        window.bookshelf.switchBookshelf('all');       // ③ 別の本棚 all へ移動
    });
    await expect.poll(() => page.evaluate(() => window.bookshelf.currentBookshelf)).toBe('all');
    // ④ ブラウザの戻る → fixshelf の表示に戻ること (hashchange が握り潰されていれば all のまま残る)
    await page.goBack();
    await expect.poll(() => page.evaluate(() => window.bookshelf.currentBookshelf)).toBe('fixshelf');
    expect(errors).toEqual([]);
});

test('_setHash: hash が同じ時は selfHandled でも router._suppressNext を立てない (イシュー#104・ホワイトボックス契約テスト)', async ({ page }) => {
    // ホワイトボックスでの Red→Green 実証を試みたが、②が指摘したバグ発生箇所 (_setHash の
    // else ブランチ) には「hash が同じなら else-if 分岐で明示 dispatch する」という既存の
    // ガードがあり、②が示した再現手順 (同一本棚を選び直す = hash 不変の操作) は常にこの
    // else-if 分岐を通るため、else ブランチには到達しないことが実測で判明した (②レビュー
    // 実測との差異)。つまりこの操作単体では Red→Green を再現できない。ここでは代わりに
    // _setHash の契約 (hash 不変なら selfHandled=true でも _suppressNext に触れない) を
    // 直接固定し、将来 else-if の条件が崩れた場合の安全網とする。
    await bootApp(page);
    const result = await page.evaluate(() => {
        const r = window.bookshelf.router;
        window.bookshelf.switchBookshelf('fixshelf');
        r._suppressNext = false; // ①のフラグ消費を模して既知の状態に初期化
        r._setHash(window.location.hash, false, true); // 現在と同じ hash を selfHandled=true で再設定
        return r._suppressNext;
    });
    expect(result).toBe(false);
});

test('P5: モバイル下部ナビの現在地ハイライト (.is-active) が配線されている', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 800 });
    await bootApp(page);
    const homeItem = page.locator('#mobile-bottom-nav [data-mobile-nav="home"]');
    // ホーム表示時は home が is-active
    await navigateHome(page);
    await expect(homeItem).toHaveClass(/is-active/);
    // 本棚を開くと home の is-active が外れる
    await page.evaluate(() => window.bookshelf.switchBookshelf('all'));
    await expect(homeItem).not.toHaveClass(/is-active/);
});

test('P1: プラグインは設定の一覧から開ける (左ペイン降格後の到達経路)', async ({ page }) => {
    const errors = await bootApp(page);
    await page.locator('#sidebar-settings').click();
    await expect(page.locator('#settings-modal')).toHaveClass(/show/);
    await page.locator('.settings-cat[data-cat="plugins-section"]').click();
    // イシュー#943: 設定の行からプラグインの専用ページ #/plugins へ移る
    await expect(page.locator('#plugins-page')).toHaveClass(/show/);
    await expect(page.locator('#plugins-page #plugin-list-section')).toBeVisible();
    await expect.poll(() => page.evaluate(() => location.hash)).toBe('#/plugins');
    expect(errors).toEqual([]);
});

test('P1: 切り替え bookshelf.flag.pluginsPage=0 の時は、今の設定の節が開く (イシュー#943・戻せる道)', async ({ page }) => {
    await page.addInitScript(() => { try { localStorage.setItem('bookshelf.flag.pluginsPage', '0'); } catch (_) { /* no-op */ } });
    const errors = await bootApp(page);
    await page.locator('#sidebar-settings').click();
    await expect(page.locator('#settings-modal')).toHaveClass(/show/);
    await page.locator('.settings-cat[data-cat="plugins-section"]').click();
    await expect(page.locator('#plugins-section')).toHaveJSProperty('open', true);
    await expect(page.locator('#plugins-section #plugin-list-section')).toBeVisible();
    await expect(page.locator('#plugins-page')).not.toHaveClass(/show/);
    expect(errors).toEqual([]);
});

test('P1: 「公開」ボタンで公開ページ管理モーダルが開く', async ({ page }) => {
    const errors = await bootApp(page);
    await page.locator('#sidebar-publish').click();
    await expect(page.locator('#publish-pages-modal')).toHaveClass(/show/);
    expect(errors).toEqual([]);
});
