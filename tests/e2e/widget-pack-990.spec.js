// イシュー#990: ピン留めメモの「編集」は、本体の Markdown の面 (api.openMarkdownEditor・長文メモと同じツールバー付き) で書く。
// 経路を通す: カードの「…」の「編集」(0.8.0・イシュー#1000)・「メモを書く」を押す → 面でツールバーと打鍵 → 完了 → 読む表示・端末・保存先のファイル。
// 面を開けない本体 (openMarkdownEditor が null) では、前と同じカードの中の欄で書く。
// 保存先はハブの模擬 (tests/e2e/helpers/plugin-store.js)。本番へ通信しない。
import { test, expect } from './helpers/test-base.js';
import { bootWithPluginStore, loadedPluginIds } from './helpers/plugin-store.js';
import { waitForHubStartupForTest } from './helpers/gate-hub.js';
import { openPinnedMemoMenuEdit } from './helpers/pinned-memo.js';

const MAIN_FILE = 'plugins/widget-pack/data/pinned-memo.json';
const fileOf = (key) => (key === 'main' ? MAIN_FILE : `plugins/widget-pack/data/pinned-memo-${key}.json`);
const memoFile = (text) => JSON.stringify({ v: 1, text, at: '2026-12-19T00:00:00.000Z' });
const remoteText = (mock, key) => { const t = mock.store.get(fileOf(key)); return t ? JSON.parse(t).text : null; };
const layoutFiles = (widgets) => ({ 'private/main.json': JSON.stringify({ home: { widgets } }) });
const cardsOf = (page) => page.locator('#dashboard-grid .dashboard-widget[data-widget-id^="pinned-memo"]');
const face = (page) => page.locator('#md-face');
const ONE = [{ id: 'pinned-memo', span: 12, config: { memo: 'main' } }];
const TWO = [{ id: 'pinned-memo', span: 6, config: { memo: 'main' } }, { id: 'pinned-memo', span: 6, config: { memo: 'm2' } }];

async function goHome(page) {
    await waitForHubStartupForTest(page);
    await expect.poll(() => page.evaluate(() => Array.isArray(window.bookshelf?.pluginLoader?.standardUpdates)), { timeout: 30_000 }).toBe(true);
    await expect.poll(() => loadedPluginIds(page)).toContain('widget-pack');
    await page.evaluate(() => { if (location.hash && location.hash !== '#') location.hash = '#'; });
    await expect(page.locator('#dashboard')).toBeVisible();
}
/** 面の本文を CodeMirror から読む (面の外から bookshelf._ を使わない) */
const faceValue = (page) => page.evaluate(() => document.querySelector('#md-face .CodeMirror')?.CodeMirror?.getValue() ?? null);

test.use({ viewport: { width: 1280, height: 900 } });

test('編集 → 面 → ツールバーの太字と打鍵 → 完了: 読む表示に出て、保存先のファイルに入り、再読み込みで残る', async ({ page }) => {
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    const mock = await bootWithPluginStore(page, { files: { ...layoutFiles(ONE), [MAIN_FILE]: memoFile('前の行') } });
    await goHome(page);
    const card = cardsOf(page).first();
    await expect(card.locator('.wp-pm-view')).toContainText('前の行', { timeout: 20_000 });
    await openPinnedMemoMenuEdit(page, card); // 0.8.0: 読む表示の「編集」は「…」の中 (イシュー#1000)
    await expect(face(page)).toHaveClass(/show/);
    await expect(page.locator('#md-face-fs-title')).toContainText('ピン留めメモ');
    expect(await faceValue(page)).toBe('前の行');
    // カードの中の欄は出さない (書く入口は面の1つ)
    await expect(card.locator('textarea.widget-pinned-memo')).toBeHidden();
    await page.evaluate(() => { const cm = document.querySelector('#md-face .CodeMirror').CodeMirror; cm.focus(); cm.setCursor(cm.lineCount(), 0); });
    await page.keyboard.press('Enter');
    await face(page).locator('.editor-toolbar button[title="太字"]').click();
    await page.keyboard.type('強い字');
    await page.locator('#md-face-fs-done').click();
    await expect(face(page)).not.toHaveClass(/show/);
    await expect(card.locator('.wp-pm-view strong')).toHaveText('強い字');
    await expect.poll(() => remoteText(mock, 'main'), { timeout: 15_000 }).toBe('前の行\n**強い字**');
    await page.reload();
    await goHome(page);
    await expect(cardsOf(page).first().locator('.wp-pm-view strong')).toHaveText('強い字', { timeout: 20_000 });
    expect(errors).toEqual([]);
});

test('空の時は「メモを書く」の1行だけ (欄は出さない)。押すと面が開き、書いて完了すると読む表示になる', async ({ page }) => {
    const mock = await bootWithPluginStore(page, { files: { ...layoutFiles(ONE) } });
    await goHome(page);
    const card = cardsOf(page).first();
    const write = card.locator('.wp-pm-write');
    await expect(write).toBeVisible({ timeout: 20_000 });
    await expect(write).toContainText('メモを書く');
    await expect(card.locator('textarea.widget-pinned-memo')).toBeHidden();
    await expect(card.locator('.wp-pm-toggle')).toBeHidden();
    await write.click();
    await expect(face(page)).toHaveClass(/show/);
    await face(page).locator('.CodeMirror').click();
    await page.keyboard.type('はじめの一行');
    await page.locator('#md-face-fs-done').click();
    await expect(face(page)).not.toHaveClass(/show/);
    await expect(card.locator('.wp-pm-view')).toContainText('はじめの一行');
    await expect(write).toBeHidden();
    await expect.poll(() => remoteText(mock, 'main'), { timeout: 15_000 }).toBe('はじめの一行');
});

test('面で打っている間に別の端末の本文が保存先に来ても差し替わらず、閉じた後に両方残る', async ({ page }) => {
    const mock = await bootWithPluginStore(page, { files: { ...layoutFiles(ONE), [MAIN_FILE]: memoFile('共通') } });
    await goHome(page);
    const card = cardsOf(page).first();
    await expect(card.locator('.wp-pm-view')).toContainText('共通', { timeout: 20_000 });
    await expect.poll(() => page.evaluate(() => localStorage.getItem('bookshelf_pinnedMemo_sync_v1'))).not.toBeNull();
    await openPinnedMemoMenuEdit(page, card); // 0.8.0: 読む表示の「編集」は「…」の中 (イシュー#1000)
    await expect(face(page)).toHaveClass(/show/);
    await page.evaluate(() => { const cm = document.querySelector('#md-face .CodeMirror').CodeMirror; cm.focus(); cm.setCursor(cm.lineCount(), 0); });
    await page.keyboard.type('\nこの端末');
    // 別の端末が書いた (保存先だけ変わる)。打っている間は端末へ書いた後の突き合わせでも面と欄を差し替えない
    mock.store.set(MAIN_FILE, memoFile('共通\n別の端末'));
    await page.waitForTimeout(6000); // 400ms で端末・5秒で保存先へ送る予約を越える
    expect(await faceValue(page)).toBe('共通\nこの端末');
    await page.locator('#md-face-fs-done').click();
    await expect(face(page)).not.toHaveClass(/show/);
    await expect.poll(() => remoteText(mock, 'main'), { timeout: 15_000 }).toContain('この端末');
    const last = remoteText(mock, 'main');
    expect(last).toContain('別の端末');
    await expect(card.locator('.wp-pm-view')).toContainText('この端末');
    await expect(card.locator('.wp-pm-view')).toContainText('別の端末');
});

test('面を開けない本体 (openMarkdownEditor が null) では、「…」の「編集」でカードの中の欄が開き「完了」で書く', async ({ page }) => {
    await page.addInitScript(() => {
        const patch = () => {
            const C = window.BookshelfPluginAPI;
            if (!C || !C.prototype) { setTimeout(patch, 0); return; }
            C.prototype.openMarkdownEditor = async () => null;
        };
        patch();
    });
    const mock = await bootWithPluginStore(page, { files: { ...layoutFiles(ONE), [MAIN_FILE]: memoFile('前の行') } });
    await goHome(page);
    const card = cardsOf(page).first();
    await expect(card.locator('.wp-pm-view')).toContainText('前の行', { timeout: 20_000 });
    await openPinnedMemoMenuEdit(page, card); // 0.8.0: 読む表示の「編集」は「…」の中 (イシュー#1000)
    const ta = card.locator('textarea.widget-pinned-memo');
    await expect(ta).toBeVisible();
    await expect(page.locator('#md-face.show')).toHaveCount(0);
    await ta.fill('欄で書いた');
    await card.locator('.wp-pm-toggle').click();
    await expect(card.locator('.wp-pm-view')).toContainText('欄で書いた');
    await expect.poll(() => remoteText(mock, 'main'), { timeout: 15_000 }).toBe('欄で書いた');
});

test('2枚のメモは面で書いても別々の本文・別々のファイル', async ({ page }) => {
    const mock = await bootWithPluginStore(page, { files: { ...layoutFiles(TWO), [MAIN_FILE]: memoFile('一枚目') } });
    await goHome(page);
    await expect(cardsOf(page)).toHaveCount(2, { timeout: 20_000 });
    const second = cardsOf(page).nth(1);
    await second.locator('.wp-pm-write').click();
    await expect(face(page)).toHaveClass(/show/);
    expect(await faceValue(page)).toBe('');
    await face(page).locator('.CodeMirror').click();
    await page.keyboard.type('二枚目');
    await page.locator('#md-face-fs-done').click();
    await expect(second.locator('.wp-pm-view')).toContainText('二枚目');
    await expect(cardsOf(page).first().locator('.wp-pm-view')).toHaveText('一枚目');
    await expect.poll(() => remoteText(mock, 'm2'), { timeout: 15_000 }).toBe('二枚目');
    expect(remoteText(mock, 'main')).toBe('一枚目');
});

test('「キャンセル」: 打った後に押すと確認が出て、確かめると開いた時の本文に戻る (端末と保存先も)', async ({ page }) => {
    const mock = await bootWithPluginStore(page, { files: { ...layoutFiles(ONE), [MAIN_FILE]: memoFile('開いた時の本文') } });
    await goHome(page);
    const card = cardsOf(page).first();
    await expect(card.locator('.wp-pm-view')).toContainText('開いた時の本文', { timeout: 20_000 });
    await openPinnedMemoMenuEdit(page, card); // 0.8.0: 読む表示の「編集」は「…」の中 (イシュー#1000)
    await expect(face(page)).toHaveClass(/show/);
    await page.evaluate(() => { const cm = document.querySelector('#md-face .CodeMirror').CodeMirror; cm.focus(); cm.setCursor(cm.lineCount(), 0); });
    await page.keyboard.type('\n取り消す字');
    await page.waitForTimeout(600); // 端末へは 400ms で入る
    expect(await page.evaluate(() => localStorage.getItem('bookshelf_pinnedMemo_v1'))).toBe('開いた時の本文\n取り消す字');
    await page.locator('#md-face-fs-cancel').click();
    await expect(page.locator('.cfm-box')).toContainText('変更を破棄しますか？');
    await page.locator('.cfm-ok').click();
    await expect(face(page)).not.toHaveClass(/show/);
    await expect(card.locator('.wp-pm-view')).toHaveText('開いた時の本文');
    await expect.poll(() => page.evaluate(() => localStorage.getItem('bookshelf_pinnedMemo_v1'))).toBe('開いた時の本文');
    await page.waitForTimeout(6000); // 保存先へ送る予約を越える
    expect(remoteText(mock, 'main')).toBe('開いた時の本文');
});
