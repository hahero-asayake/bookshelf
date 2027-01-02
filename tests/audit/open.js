// 画面IDごとの開き方 (docs/audit/machine-checks.md §1-1)。画面の一覧は screens.js。
// 開き方は ①利用者の操作 ②tests/e2e/helpers/ の関数 ③公開の窓口 (先頭に _ の無いメソッド) の順で書く。
//   open(page, ctx)   画面を開く。ctx = { data, theme, anchors: { shelfId, asin } } (app.js の bootApp が返す)
//   root              開いたことを確かめる要素
//   after             前の画面を開いた状態から続けて開く時の、前の画面ID
//   applies(page)     この幅で出る画面かどうか (省略時は全部の幅で出る)
//   boot              起動の指定 (列の先頭の画面だけ。例 { data: 'empty' }・{ ua: 'ios' })。指定のある列は、その起動で1回だけ回す
//   each(page, visit, ctx)  中に段がある画面。段を1つ開くたびに visit(段の名前) を呼ぶ
import { expect } from '@playwright/test';
import { openSettingsByClick } from '../e2e/helpers/settings.js';
import { addBlock } from '../e2e/helpers/art-editor.js';
import { openDrawer, openCommandPalette } from '../e2e/helpers/nav.js';
import { showConflictDialogForTest } from '../e2e/helpers/sync.js';
import { mockPublishAdapter, sampleArticles } from './app.js';
import { OPENERS_ARTICLE } from './open-article.js';
import { OPENERS_MAIN } from './open-main.js';
import { OPENERS_DIALOGS } from './open-dialogs.js';

// 記事の一覧のカードの絵は、画面に入ったカード (上下400pxの余白まで) だけ後から出る (IntersectionObserver)。
// 絵の出る前後で検出が変わらないよう、見張りの範囲に入っているカードが全部「絵あり」か「絵を作れない」になるまで待つ。
// 範囲はアプリの見張りと同じく、画面 (上下400px広げる) と、スクロールで切れる親の枠を重ねたもの
async function waitCardImagesSettled(page) {
    await expect.poll(() => page.evaluate(() => {
        const cards = Array.from(document.querySelectorAll('#art-list .pp-card'));
        if (!cards.length) return -1;
        const vh = window.innerHeight; const vw = window.innerWidth;
        return cards.filter((card) => {
            if (card.classList.contains('pp-card-has-img') || card.classList.contains('pp-card-no-img')) return false;
            let r = card.getBoundingClientRect();
            let top = r.top; let bottom = r.bottom; let left = r.left; let right = r.right;
            for (let el = card.parentElement; el && el !== document.body; el = el.parentElement) {
                const cs = getComputedStyle(el);
                if (cs.overflowY === 'visible' && cs.overflowX === 'visible') continue;
                r = el.getBoundingClientRect();
                top = Math.max(top, r.top); bottom = Math.min(bottom, r.bottom); left = Math.max(left, r.left); right = Math.min(right, r.right);
            }
            top = Math.max(top, -400); bottom = Math.min(bottom, vh + 400); left = Math.max(left, 0); right = Math.min(right, vw);
            return bottom > top && right > left;   // 見張りの範囲に入っているのに、まだ絵が決まっていない
        }).length;
    }), { timeout: 20000 }).toBe(0);
}

const BASE = {
    home: {
        root: '#dashboard',
        open: async (page) => { await expect(page.locator('#dashboard .dashboard-widget').first()).toBeVisible(); },
    },
    'home-edit': {
        after: 'home',
        root: '#dashboard-grid',
        open: async (page) => {
            // 前の形(編集モード)の面＝切り替えを0にして描き直してから入る
            await page.evaluate(() => { localStorage.setItem('bookshelf.flag.homeLayoutOps', '0'); window.bookshelf.dashboard.render(); });
            await page.locator('#dashboard-edit-toggle').click();
            await expect(page.locator('#dashboard-grid')).toHaveClass(/is-edit-mode/);
        },
    },
    shelf: {
        root: '#bookshelf',
        open: async (page, ctx) => {
            await page.evaluate((id) => window.bookshelf.switchBookshelf(id), ctx.anchors.shelfId);
            await expect(page.locator('#bookshelf .book-item').first()).toBeVisible();
        },
    },
    'book-detail': {
        after: 'shelf',
        root: '#book-detail-pane',
        open: async (page, ctx) => { await page.locator(`#bookshelf .book-item[data-asin="${ctx.anchors.asin}"]`).first().click(); },
    },
    settings: {
        root: '#settings-modal',
        open: async (page) => { await openSettingsByClick(page); },
    },
    'settings-cat': {
        after: 'settings',
        root: '#settings-modal',
        // 設定の節を、画面にあるものを全部、1つずつ開く
        each: async (page, visit) => {
            // hidden の節 (運営者だけに出る管理の節) は、今の利用者には出ないので回さない
            // プラグインの行は専用ページ (plugins-page) へ移る。別の行 'plugins-page' で数える (同じ面を2回数えない・イシュー#943)
            const cats = await page.locator('#settings-master .settings-cat[data-cat]').evaluateAll((els) => els.filter((el) => !el.hidden && el.dataset.cat !== 'plugins-section').map((el) => el.dataset.cat));
            expect(cats.length).toBeGreaterThan(0);
            for (const cat of cats) {
                await page.locator(`#settings-master .settings-cat[data-cat="${cat}"]`).click();
                await visit(cat);
                // どの幅でも「一覧 → 節」の2段。戻るで一覧へ戻る (イシュー#1147)
                await page.goBack();
                await expect(page.locator(`#settings-master .settings-cat[data-cat="${cat}"]`)).toBeVisible();
            }
        },
    },
    // イシュー#943: プラグインの専用ページ。設定の行「プラグイン」を押して開く (親＝設定の一覧)
    'plugins-page': {
        after: 'settings',
        root: '#plugins-page',
        open: async (page) => {
            await page.locator('#settings-master .settings-cat[data-cat="plugins-section"]').click();
            await expect(page.locator('#plugins-page')).toHaveClass(/show/);
            // 監査の見本は保存先が無く、プラグインは0個のことがある＝常に出る「プラグインを追加」の行で着いたことを見る
            await expect(page.locator('#plugin-add-open')).toBeVisible();
        },
    },
    'publish-list': {
        root: '#art-new',
        open: async (page) => {
            await mockPublishAdapter(page);
            await page.evaluate(() => window.bookshelf.openPublishPagesModal());
        },
    },
    // イシュー#791: 記事のある一覧 (格子のカード・道具の段)。道具の段は記事が1件以上の時だけ出る＝root で見えていることを確かめる
    'publish-list-filled': {
        root: '#art-list-sort-btn',
        open: async (page, ctx) => {
            await mockPublishAdapter(page, { articles: sampleArticles(ctx.data) });
            await page.evaluate(() => window.bookshelf.openPublishPagesModal());
            await expect(page.locator('#art-list-sort-btn')).toBeVisible();
            await waitCardImagesSettled(page);
        },
    },
    'art-drawer': {
        after: 'art-edit',
        root: '#art-drawer',
        open: async (page) => { await addBlock(page, 'shelf', 'first'); },
    },
    drawer: {
        root: '#app-sidebar',
        applies: (page) => page.locator('[data-mobile-nav="shelves"]').isVisible(),
        open: async (page) => {
            await openDrawer(page);
            await expect(page.locator('body')).toHaveClass(/drawer-open/);
        },
    },
    'command-palette': {
        root: '#command-palette',
        open: async (page) => { await openCommandPalette(page); },
    },
    import: {
        root: '#import-modal',
        open: async (page) => { await page.evaluate(() => window.bookshelf.showImportModal()); },
        // 中の段: 最初の表示と、折りたたみ (details) を全部開いた状態
        each: async (page, visit) => {
            await visit('最初の表示');
            const closed = page.locator('#import-modal details:not([open]) > summary:visible');
            for (let guard = 0; guard < 20 && await closed.count() > 0; guard++) await closed.first().click();
            await visit('折りたたみを全部開く');
            // 本を選ぶ所 (イシュー#1211)。新しい本・読み放題・利用終了・長い題が並んだ形
            const book = (n, o = {}) => ({ title: `見本の本${n}`, authors: `見本の著者${n}`, acquiredTime: 1700000000000 + n * 86400000, readStatus: 'UNKNOWN', asin: `B0AUDIT00${n}`, productImage: '', ...o });
            await page.locator('#kindle-paste-input').fill(JSON.stringify([book(1, { title: '海と港と灯台が出てくる、とても長い題名の物語　上巻（新装版）' }), book(2, { originType: 'Ku' }), book(3, { statusFromPlatformSearch: 'Revoked' })]));
            await page.locator('#import-from-paste').click();
            await expect(page.locator('#book-selection')).toBeVisible();
            await visit('本を選ぶ所');
        },
    },
    'add-book': {
        root: '#add-book-modal',
        open: async (page) => { await page.evaluate(() => window.bookshelf.showAddBookModal()); },
    },
    exclusions: {
        root: '#exclusions-modal',
        open: async (page) => { await page.evaluate(() => window.bookshelf.showExclusionsModal()); },
    },
    'shortcut-help': {
        root: '#shortcut-help-modal',
        open: async (page) => { await page.evaluate(() => window.bookshelf.showShortcutHelp()); },
    },
    'shelves-manage': {
        root: '#shelves-page',
        open: async (page) => { await page.evaluate(() => window.bookshelf.showBookshelfManager()); },
    },
    'shelf-form': {
        root: '#shelves-page',
        open: async (page) => { await page.evaluate(() => window.bookshelf.showBookshelfForm()); },
    },
    'sync-conflict': {
        root: '#sync-conflict-dialog',
        open: async (page) => { await showConflictDialogForTest(page, 'GitHub'); },
    },
};

export const OPENERS = { ...BASE, ...OPENERS_ARTICLE, ...OPENERS_MAIN, ...OPENERS_DIALOGS };
