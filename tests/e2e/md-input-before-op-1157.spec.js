// イシュー#1157: スマホの入力 (CodeMirror の contenteditable) は、キーを伴わずに入った字 (変換の確定・貼り付け・予測変換) を
// 約80ms 後にまとめて値へ写す。その前に改行・削除などのキーや書式のボタンが値を書き換えても、入った字が残る事を見る。
// 決まり: 字を入れた後・操作の前には待ちを入れない (待つと写し終わり、直しが無くても緑になる)。ボタンは page の中で
// click() を呼ぶ＝locator.click の前の確かめの間に写し終わるのを避ける (どちらも md-input-flush-1055 と同じ)。
// 端末: chromium は Android の UA に替えて contenteditable にする。webkit (iPhone 相当) は元の UA のまま。
import { test, expect } from './helpers/test-base.js';
import { bootWithPluginStore, loadedPluginIds } from './helpers/plugin-store.js';
import { waitForHubStartupForTest } from './helpers/gate-hub.js';
import { waitForAppLoaded } from './helpers/app-misc.js';
import { openBookMemoInAppEditor, waitForBookMemoEditor, getBookMemoValue } from './helpers/book-memo.js';
import { addBlock, waitForArtTextFsEditor } from './helpers/art-editor.js';

const ANDROID_UA = 'Mozilla/5.0 (Linux; Android 14; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Mobile Safari/537.36';
test.use({
    userAgent: async ({ browserName, userAgent }, use) => { await use(browserName === 'chromium' ? ANDROID_UA : userAgent); },
    hasTouch: true,
    viewport: { width: 390, height: 844 },
});

const OLD = '前の本文';
const TXT = '一行目の文';
const MEMO_ASIN = 'B0PS000001';
const MEMO_FILE = 'private/books/B0PS000001__テスト漫画_1.md';
const MEMO = '#book-memo-modal';
const FACE = '#md-face';
const ART = '.art-fs-text-editor';

const PROBE = {
    'manifest.json': JSON.stringify({ id: 'mdprobe', name: '試しの面', version: '0.0.1', description: '試し', icon: 'box', publishable: false, categories: ['widget'], files: ['index.js'], dependencies: [] }),
    'index.js': `export default function (api) {
        api.registerWidget({ id: 'mdprobe-w', label: '試しの面', icon: 'box', defaultSpan: 12, allowedSizes: ['lg'],
            render: (el) => {
                el.innerHTML = '<button type="button" class="btn btn-secondary mdprobe-open">開く</button>';
                el.querySelector('.mdprobe-open').addEventListener('click', async () => {
                    window.__md = await api.openMarkdownEditor({ title: '試しのメモ', value: '前の本文', placeholder: '書く' });
                });
            } });
    }`,
};

async function boot(page, { widgets = [], files = {}, plugins = {} } = {}) {
    await bootWithPluginStore(page, { plugins, files: { 'private/main.json': JSON.stringify({ home: { widgets } }), ...files } });
    await waitForAppLoaded(page, { minBooks: 1 });
    await waitForHubStartupForTest(page);
    await expect.poll(() => loadedPluginIds(page), { timeout: 30_000 }).toEqual(expect.arrayContaining(['widget-pack', 'memo-templates', ...Object.keys(plugins)]));
    await page.evaluate(() => { if (location.hash && location.hash !== '#') location.hash = '#'; });
    if (await page.evaluate(() => document.body.classList.contains('drawer-open'))) {
        await page.mouse.click(382, 400);
        await expect(page.locator('body')).not.toHaveClass(/drawer-open/);
    }
}

/** 本文を押して末尾へ。ここで、この端末の入力が contenteditable である事も確かめる (違えば、この spec は何も見ていない) */
async function focusEnd(page, root) {
    await page.locator(`${root} .CodeMirror`).click();
    await expect(page.locator(`${root} .CodeMirror [contenteditable="true"]`)).toBeFocused();
    await page.keyboard.press('Control+End');
}

/** 読書ノートを開き、前の本文の下の空の行にカーソルを置く */
async function openMemo(page) {
    await boot(page, { files: { [MEMO_FILE]: `---\ntitle: テスト漫画 1\n---\n\n${OLD}\n` } });
    await openBookMemoInAppEditor(page, MEMO_ASIN);
    await expect(page.locator(MEMO)).toHaveClass(/show/);
    await waitForBookMemoEditor(page);
    await focusEnd(page, MEMO);
    await page.keyboard.press('Enter');
    await expect.poll(() => getBookMemoValue(page)).toBe(`\n${OLD}\n\n`);
}

/** ボタンの列のボタンを押し、メニューが出る物は続けてその中も押す (1回の evaluate の中＝間を置かない) */
const press = (page, name, then = null) => page.evaluate(([root, n, t]) => {
    document.querySelector(`${root} .editor-toolbar button.${n}`).click();
    if (t) document.querySelector(t).click();
}, [MEMO, name, then]);

const HEAD = `\n${OLD}\n\n`;
const TABLE = '| 見出し1 | 見出し2 |\n| --- | --- |\n|   |   |\n|   |   |\n';

test.describe('まとめて入った字の直後の操作 (イシュー#1157)', () => {
    test.describe('読書ノート', () => {
        for (const [key, want] of [
            ['Enter', `${TXT}\n`],
            ['Backspace', TXT.slice(0, -1)],
            ['Tab', `\t${TXT}`], // 部品の元の動き: この行では行の頭に字下げが入る (待ってから押した時と同じ)
            ['Control+b', `${TXT}****`],
        ]) {
            test(`キー ${key}: 入った字が残り、その字に効く`, async ({ page }) => {
                await openMemo(page);
                await page.keyboard.insertText(TXT);
                await page.keyboard.press(key);
                await expect.poll(() => getBookMemoValue(page)).toBe(HEAD + want);
            });
        }

        for (const [label, name, then, want] of [
            ['見出し', 'mde-heading-btn', '.mde-heading-item', `## ${TXT}`],
            ['太字', 'bold', null, `${TXT}****`],
            ['箇条書き', 'unordered-list', null, `* ${TXT}`],
            ['番号付き', 'ordered-list', null, `1. ${TXT}`],
            ['引用', 'quote', null, `> ${TXT}`],
            ['リンク', 'link', null, `${TXT}[](https://)`],
            ['表', 'table', '.mde-tm-insert', `${TXT}\n\n${TABLE}`],
        ]) {
            test(`ボタン ${label}: 入った字が残り、その字に効く`, async ({ page }) => {
                await openMemo(page);
                await page.keyboard.insertText(TXT);
                await press(page, name, then);
                await expect.poll(() => getBookMemoValue(page)).toBe(HEAD + want);
            });
        }

        test('ボタン プレビュー: 入った字が、読む表示にも値にも在る', async ({ page }) => {
            await openMemo(page);
            await page.keyboard.insertText(TXT);
            await press(page, 'preview');
            await expect(page.locator(`${MEMO} .editor-preview-active`)).toContainText(TXT);
            expect(await getBookMemoValue(page)).toBe(HEAD + TXT);
        });

        test('変換の途中でボタン (太字) をタップしても、途中の字が残る', async ({ page, browserName }) => {
            test.skip(browserName !== 'chromium', '変換は CDP で入れる (chromium だけ)');
            await openMemo(page);
            const cdp = await page.context().newCDPSession(page);
            await cdp.send('Input.imeSetComposition', { text: 'にほん', selectionStart: 3, selectionEnd: 3 });
            await page.locator(`${MEMO} .editor-toolbar button.bold`).tap(); // 本物のタップ＝焦点の移りで変換が終わる所まで通す
            await expect.poll(() => getBookMemoValue(page)).toBe(`${HEAD}にほん****`);
        });

        // 見出しと表の欄は開いたままでも字が入る (つないだキーボード)。欄の中を押した時は、ボタンの列を通らない
        for (const [label, name, then, want] of [
            ['見出し', 'mde-heading-btn', '.mde-heading-item', `## ${TXT}`],
            ['表', 'table', '.mde-tm-insert', `${TXT}\n\n${TABLE}`],
        ]) {
            test(`${label}の欄を開いた後に入った字も残る`, async ({ page }) => {
                await openMemo(page);
                await press(page, name);
                await page.locator(`${MEMO} .CodeMirror [contenteditable="true"]`).focus();
                await page.keyboard.insertText(TXT);
                await page.evaluate((s) => document.querySelector(s).click(), then);
                await expect.poll(() => getBookMemoValue(page)).toBe(HEAD + want);
            });
        }
    });

    test('記事の文章ブロック: 直後の改行で、入った字が残る', async ({ page }) => {
        await boot(page);
        await page.evaluate(() => window.bookshelf.openPublishPagesModal());
        await page.locator('#art-new').click();
        await expect(page.locator('#art-edit-view')).toBeVisible();
        await addBlock(page, 'text');
        await waitForArtTextFsEditor(page);
        await focusEnd(page, ART);
        await page.keyboard.insertText(TXT);
        await page.keyboard.press('Enter');
        await page.keyboard.type('次の行');
        await page.evaluate(() => document.getElementById('art-fs-done').click());
        const drafts = () => page.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith('bookshelf_art_draft_')).map((k) => localStorage.getItem(k)).join('\n'));
        await expect.poll(drafts).toContain(`${TXT}\\n次の行`);
    });

    test('プラグインの面: 直後の改行で、入った字が残る', async ({ page }) => {
        await boot(page, { widgets: [{ id: 'mdprobe-w', span: 12 }], plugins: { mdprobe: PROBE } });
        await page.locator('.mdprobe-open').click();
        await expect(page.locator(FACE)).toHaveClass(/show/);
        await expect.poll(() => page.evaluate(() => !!window.__md)).toBe(true);
        await focusEnd(page, FACE);
        await page.keyboard.insertText(TXT);
        await page.keyboard.press('Enter');
        await expect.poll(() => page.evaluate(() => window.__md.getValue())).toBe(`${OLD}${TXT}\n`);
    });
});
