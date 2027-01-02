// イシュー#990: プラグインが api.openMarkdownEditor で開く、長文メモと同じツールバー付きの全画面の面。
// 経路を通す: 試しのプラグインのウィジェットの「開く」ボタンを押す → 面でツールバーと打鍵で書く → 完了・Esc で
// onDone に本文が渡る。onDone が false なら閉じない・エディタを読めない時は null。
// キーボード: 本物は出ない＝visualViewport を偽物に替えて縮める (widget-settings-kb-941.spec.js と同じ作り)。
// px は絶対値で比べず、同じ実行の可視域の下端と比べる。長文メモの面にも同じ作りが当たる事も見る。
import { test, expect } from './helpers/test-base.js';
import { bootWithPluginStore, loadedPluginIds } from './helpers/plugin-store.js';
import { waitForAppLoaded } from './helpers/app-misc.js';
import { openBookMemoInAppEditor, setBookMemoValue } from './helpers/book-memo.js';

const PROBE = {
    'manifest.json': JSON.stringify({ id: 'mdprobe', name: '試しの面', version: '0.0.1', description: '試し', icon: 'box', publishable: false, categories: ['widget'], files: ['index.js'], dependencies: [] }),
    'index.js': `export default function (api) {
        api.registerWidget({ id: 'mdprobe-w', label: '試しの面', icon: 'box', defaultSpan: 12, allowedSizes: ['lg'],
            render: (el) => {
                el.innerHTML = '<button type="button" class="btn btn-secondary mdprobe-open">開く</button>';
                el.querySelector('.mdprobe-open').addEventListener('click', async () => {
                    window.__md = { changes: [], done: [] };
                    const h = await api.openMarkdownEditor({ title: '試しのメモ', value: window.__mdInit || '', placeholder: '書く',
                        onChange: (t) => window.__md.changes.push(t),
                        onDone: (t) => { window.__md.done.push(t); return window.__mdBlock ? false : undefined; } });
                    window.__md.handle = h === null ? 'null' : typeof h;
                });
            } });
    }`,
};
const W = [{ id: 'mdprobe-w', span: 12 }];

async function boot(page, { width = 1280, height = 900, fakeVV = false } = {}) {
    await page.setViewportSize({ width, height });
    if (fakeVV) {
        await page.addInitScript(() => {
            class FakeVisualViewport extends EventTarget {
                constructor() { super(); this.height = window.innerHeight; this.offsetTop = 0; this.width = window.innerWidth; this.offsetLeft = 0; this.pageTop = 0; this.scale = 1; }
            }
            Object.defineProperty(window, 'visualViewport', { value: new FakeVisualViewport(), configurable: true });
        });
    }
    await bootWithPluginStore(page, { plugins: { mdprobe: PROBE }, files: { 'private/main.json': JSON.stringify({ home: { widgets: W } }) } });
    await waitForAppLoaded(page, { minBooks: 1 });
    await expect.poll(() => loadedPluginIds(page), { timeout: 30_000 }).toEqual(expect.arrayContaining(['mdprobe']));
    await page.evaluate(() => { location.hash = '#'; });
    if (await page.evaluate(() => document.body.classList.contains('drawer-open'))) {
        await page.mouse.click(width - 8, 400);
        await expect(page.locator('body')).not.toHaveClass(/drawer-open/);
    }
    await expect(page.locator('.mdprobe-open')).toBeVisible();
}
const face = (page) => page.locator('#md-face');
async function openFace(page) {
    await page.locator('.mdprobe-open').click();
    await expect(face(page)).toHaveClass(/show/);
    await expect(face(page).locator('.editor-toolbar')).toBeVisible();
    await expect(face(page).locator('#md-face-fs-title')).toHaveText('試しのメモ');
    await expect.poll(() => page.evaluate(() => window.__md && window.__md.handle)).toBe('object');
}

test.describe('汎用の Markdown の面 (イシュー#990)', () => {
    test('ツールバーと打鍵で書いて「完了」→ onDone に本文・面が閉じる・onChange も届く', async ({ page }) => {
        await boot(page);
        await openFace(page);
        await face(page).locator('.CodeMirror').click();
        await face(page).locator('.editor-toolbar button[title="太字"]').click();
        await page.keyboard.type('強い字');
        await face(page).locator('#md-face-fs-done').click();
        await expect(face(page)).not.toHaveClass(/show/);
        const md = await page.evaluate(() => window.__md);
        expect(md.done).toEqual(['**強い字**']);
        expect(md.changes.at(-1)).toBe('**強い字**');
        // 閉じた後はもう一度開ける (同時に1つ＝閉じれば空く)
        await openFace(page);
    });

    test('Esc でも onDone に本文が渡って閉じる', async ({ page }) => {
        await boot(page);
        await page.evaluate(() => { window.__mdInit = '前の本文'; });
        await openFace(page);
        await face(page).locator('.CodeMirror').click();
        await page.keyboard.press('Control+End');
        await page.keyboard.type('と足した字');
        await page.keyboard.press('Escape');
        await expect(face(page)).not.toHaveClass(/show/);
        expect((await page.evaluate(() => window.__md)).done).toEqual(['前の本文と足した字']);
    });

    test('onDone が false なら閉じない (完了・Esc とも)', async ({ page }) => {
        await boot(page);
        await page.evaluate(() => { window.__mdBlock = true; });
        await openFace(page);
        await face(page).locator('#md-face-fs-done').click();
        await expect.poll(() => page.evaluate(() => window.__md.done.length)).toBe(1);
        await expect(face(page)).toHaveClass(/show/);
        await page.keyboard.press('Escape');
        await expect.poll(() => page.evaluate(() => window.__md.done.length)).toBe(2);
        await expect(face(page)).toHaveClass(/show/);
        await page.evaluate(() => { window.__mdBlock = false; });
        await face(page).locator('#md-face-fs-done').click();
        await expect(face(page)).not.toHaveClass(/show/);
    });

    test('エディタ (EasyMDE) を読めない時は null・面は出ない', async ({ page }) => {
        await page.route(/easymde\.min\.js/, (r) => r.abort());
        await boot(page);
        await page.locator('.mdprobe-open').click();
        await expect.poll(() => page.evaluate(() => window.__md && window.__md.handle)).toBe('null');
        await expect(page.locator('#md-face.show')).toHaveCount(0);
    });
});

test.describe('キーボードが出た時の全画面の面 (イシュー#990)', () => {
    test.use({ hasTouch: true });
    const KB = 336;
    const setVV = (page, h) => page.evaluate((h) => { const vv = window.visualViewport; vv.height = h; vv.offsetTop = 0; vv.dispatchEvent(new Event('resize')); }, h);
    const geo = (page, root) => page.evaluate((root) => {
        const vb = window.visualViewport.offsetTop + window.visualViewport.height;
        const m = document.querySelector(root);
        const r = (s) => { const b = m.querySelector(s).getBoundingClientRect(); return b.top >= -0.5 && b.bottom <= vb + 0.5; };
        const cm = m.querySelector('.CodeMirror').CodeMirror; // CodeMirror は包みの要素に自分を載せている
        const c = cm.cursorCoords(true, 'window');
        const ed = m.querySelector('.CodeMirror').getBoundingClientRect();
        return { title: r(root === '#book-memo-modal' ? '.fs-page-title' : '.art-fs-title'), done: r(root === '#book-memo-modal' ? '#book-memo-fs-back' : '.art-fs-hd .btn-primary'), toolbar: r('.editor-toolbar'), cursor: c.bottom <= vb + 0.5, editorIn: ed.bottom <= vb + 0.5 };
    }, root);
    const LONG = Array.from({ length: 40 }, (_, i) => `行${i + 1}`).join('\n');

    test('汎用の面: 幅390でキーボードの模擬 (窓は縮まない) → 題・完了・ツールバー・カーソルの行が見える。戻すと印が消える', async ({ page }) => {
        await boot(page, { width: 390, height: 844, fakeVV: true });
        await page.evaluate((t) => { window.__mdInit = t; }, LONG);
        await openFace(page);
        await face(page).locator('.CodeMirror').click();
        await page.keyboard.press('Control+End');
        await setVV(page, 844 - KB);
        await expect.poll(() => geo(page, '#md-face')).toEqual({ title: true, done: true, toolbar: true, cursor: true, editorIn: true });
        await setVV(page, 844);
        await expect.poll(() => page.evaluate(() => document.getElementById('md-face').hasAttribute('data-fs-kb'))).toBe(false);
        await face(page).locator('#md-face-fs-done').click();
        await expect(face(page)).not.toHaveClass(/show/);
    });

    test('長文メモの面: 同じ模擬で題・「←」・ツールバー・カーソルの行が見える', async ({ page }) => {
        await boot(page, { width: 390, height: 844, fakeVV: true });
        await openBookMemoInAppEditor(page);
        await expect(page.locator('#book-memo-modal')).toHaveClass(/show/);
        await expect(page.locator('#book-memo-modal .editor-toolbar')).toBeVisible();
        await setBookMemoValue(page, LONG);
        await page.locator('#book-memo-modal .CodeMirror').click();
        await page.keyboard.press('Control+End');
        await setVV(page, 844 - KB);
        await expect.poll(() => geo(page, '#book-memo-modal')).toEqual({ title: true, done: true, toolbar: true, cursor: true, editorIn: true });
    });
});
