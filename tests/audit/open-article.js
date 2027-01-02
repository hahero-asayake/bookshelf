// 記事エディタと公開まわりの画面の開き方 (書き方は open.js の冒頭を参照)。
import { expect } from '@playwright/test';
import { canvas, closeArtSheet, enterArtEdit, openArtPreview, openArtPublishFace } from '../e2e/helpers/art-editor.js';

// 本棚ブロックの全画面 (art-drawer) を「完了」で閉じて編集状態へ戻る。
// 900px以下は引き出しが開いたまま全画面を覆うので、先に引き出しを閉じる (#529)
async function finishBlockForm(page) {
    await closeArtSheet(page);
    const done = page.locator('#art-fs-done');
    if (await done.isVisible()) await done.click();
    await expect(page.locator('#art-edit-view')).toHaveAttribute('data-art-mode', 'edit');
}

export const OPENERS_ARTICLE = {
    'art-list-sheet': { // #785 step5: 一覧の並び順と絞り込みの下から出る画面 (道具の段は記事が1件以上の時だけ出る＝#791)
        after: 'publish-list-filled',
        root: '#art-list-sheet',
        open: async (page) => { await page.locator('#art-list-sort-btn').click(); },
    },
    'art-ad-sheet': { // #1065: 「仕上げとpush」の広告の1枚。行は artFinish が入の時だけ出る
        after: 'art-publish',
        root: '#art-ad-sheet',
        open: async (page) => { await page.locator('#art-fin-ad-row').click(); },
    },
    'art-target-sheet': { // #1065: 送り先の設定。一覧の頭の口は artFinish が入の時だけ出る
        after: 'publish-list-filled',
        root: '#art-target-sheet',
        open: async (page) => { await page.locator('#art-dest-open').click(); },
    },
    'art-bulk-bar': { // #1136: 記事を選択している状態の下の帯 (入口は記事が1件以上の時だけ押せる)
        after: 'publish-list-filled',
        root: '#art-bulk-bar',
        open: async (page) => { await page.locator('#art-list-select').click(); },
    },
    'art-edit': {
        after: 'publish-list',
        root: '#art-edit-view[data-art-mode="edit"]',
        open: async (page) => {
            await page.click('#art-new');
            await enterArtEdit(page); // #1065: 開いたらすぐ書ける (押す物は無い)
            await canvas(page).locator('.art-cv-ins-btn').last().waitFor();
        },
    },
    'art-more-menu': {
        after: 'art-edit',
        root: '#art-more-menu',
        open: async (page) => { await page.click('#art-more-btn'); },
    },
    // プレビューはブロックが1つ以上ある時だけ開く。本棚ブロックを足した art-drawer の続きで開く
    'art-preview': {
        after: 'art-drawer',
        root: '#pp-preview-modal',
        open: async (page) => {
            await finishBlockForm(page);
            await openArtPreview(page);
        },
    },
    'art-look-sheet': {
        after: 'art-publish', // #1065: 見た目とタグの行は「仕上げとpush」の面に在る
        root: '#art-look-sheet',
        open: async (page) => { await page.locator('#art-look-btn').click(); },
    },
    'art-tag-sheet': {
        after: 'art-publish',
        root: '#art-tag-sheet',
        open: async (page) => { await page.locator('#art-tag-row').click(); await expect(page.locator('#art-tag-sheet')).toBeVisible(); },
    },
    'art-publish': {
        after: 'art-edit',
        root: '#art-publish-modal',
        open: async (page) => { await openArtPublishFace(page); },
    },
    'art-add-sheet': {
        after: 'art-edit',
        root: '#art-add-sheet',
        open: async (page) => {
            // ＋ のクリックがまれに届かない窓がある (#372)。シートが開くまでだけ繰り返す
            await expect(async () => {
                await canvas(page).locator('.art-cv-ins-btn').last().click();
                await expect(page.locator('#art-add-sheet [data-block-type="text"]')).toBeVisible({ timeout: 2000 });
            }).toPass({ timeout: 10000 });
        },
    },
    'art-fs': {
        after: 'art-add-sheet',
        root: '#art-fs-done',
        open: async (page) => {
            await page.locator('#art-add-sheet [data-block-type="text"]').click();
            await expect(page.locator('#art-edit-view')).toHaveAttribute('data-art-mode', 'form');
            // 書式つきエディタの準備が済むと、元の textarea は隠れる。済む前に測ると、検出が実行ごとに揺れる
            await expect(page.locator('#art-text-fs-textarea')).toBeHidden({ timeout: 10000 });
        },
    },
    'art-fs-shelf': { // #1163: 本棚ブロックの全画面。本を3冊入れて、1冊の行・見出しの行・つまみを出す
        after: 'art-drawer',
        root: '#art-fs-done',
        open: async (page) => {
            for (let i = 0; i < 3; i++) {
                await page.locator('#art-drawer-list .art-drawer-item').nth(i).click();
                await expect(page.locator('#art-blocks .art-fs-row')).toHaveCount(i + 1);
            }
            await closeArtSheet(page);
            await expect(page.locator('#art-drawer')).not.toHaveClass(/is-open/);
        },
    },
    'art-item-menu': { // #1163
        after: 'art-fs-shelf',
        root: '#art-item-menu',
        open: async (page) => { await page.locator('#art-blocks .art-fs-more').nth(1).click(); },
    },
    'art-fs-undo': { // #1163: 動かした後の知らせ (8秒で消えるので、測る間は残す)
        after: 'art-fs-shelf',
        root: '#toast-container .toast:has(.toast-action)',
        open: async (page) => {
            await page.evaluate(() => { const t = window.toast; window.toast = (m, o = {}) => t(m, o.action ? { ...o, duration: 600_000 } : o); });
            await page.locator('#art-blocks .art-fs-grip').nth(1).press('ArrowDown');
        },
    },
    'art-blk-menu': {
        after: 'art-drawer',
        root: '#art-blk-menu',
        open: async (page) => {
            await finishBlockForm(page);
            await canvas(page).locator('.art-cv-more').first().click();
        },
    },
    'art-drawer-shelf-popover': {
        after: 'art-drawer',
        root: '#art-drawer-shelf-popover',
        open: async (page) => { await page.locator('#art-drawer-shelf-btn').click(); },
    },
};
