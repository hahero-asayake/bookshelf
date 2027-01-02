// イシュー#1055: スマホの入力 (CodeMirror の contenteditable) は、打った字を約80ms 後にまとめて値へ写す。
// その前に閉じる・離れても最後の字が失われない事、キャンセルで破棄した字が残らない事を、画面の経路で見る。
// 決まり: 打った後・閉じる前には待ちを入れない (待つと写し終わり、直しが無くても緑になる)。閉じるボタンも page の中で
// click() を呼ぶ＝locator.click の前の確かめの間に写し終わるのを避ける。
// 端末: chromium は Android の UA に替えて contenteditable にする。webkit (iPhone 相当) は元の UA のまま。
import { test, expect } from './helpers/test-base.js';
import { bootWithPluginStore, loadedPluginIds } from './helpers/plugin-store.js';
import { waitForHubStartupForTest } from './helpers/gate-hub.js';
import { waitForAppLoaded } from './helpers/app-misc.js';
import { openPinnedMemoMenuEdit } from './helpers/pinned-memo.js';
import { openBookMemoInAppEditor, waitForBookMemoEditor, getBookMemoValue } from './helpers/book-memo.js';
import { addBlock, waitForArtTextFsEditor } from './helpers/art-editor.js';

const ANDROID_UA = 'Mozilla/5.0 (Linux; Android 14; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Mobile Safari/537.36';
test.use({
    userAgent: async ({ browserName, userAgent }, use) => { await use(browserName === 'chromium' ? ANDROID_UA : userAgent); },
    hasTouch: true,
    viewport: { width: 390, height: 844 },
});

const OLD = '前の本文';
const ADD = 'と足した字';
const PIN_FILE = 'plugins/widget-pack/data/pinned-memo.json';
const ART_FILE = 'private/publish/articles.json';
const MEMO_ASIN = 'B0PS000001';
const MEMO_FILE = 'private/books/B0PS000001__テスト漫画_1.md';
const FACE = '#md-face';
const ART = '.art-fs-text-editor';
const MEMO = '#book-memo-modal';

const PROBE = {
    'manifest.json': JSON.stringify({ id: 'mdprobe', name: '試しの面', version: '0.0.1', description: '試し', icon: 'box', publishable: false, categories: ['widget'], files: ['index.js'], dependencies: [] }),
    'index.js': `export default function (api) {
        api.registerWidget({ id: 'mdprobe-w', label: '試しの面', icon: 'box', defaultSpan: 12, allowedSizes: ['lg'],
            render: (el) => {
                el.innerHTML = '<button type="button" class="btn btn-secondary mdprobe-open">開く</button>';
                el.querySelector('.mdprobe-open').addEventListener('click', async () => {
                    const md = window.__md = { log: [], handle: null };
                    md.handle = await api.openMarkdownEditor({ title: '試しのメモ', value: '前の本文', placeholder: '書く',
                        onChange: (t) => { md.log.push('change:' + t); },
                        onDone: (t) => { md.log.push('done:' + t); },
                        onClose: () => { md.log.push('close'); } });
                });
            } });
    }`,
};

async function boot(page, { widgets = [], files = {}, plugins = {} } = {}) {
    const mock = await bootWithPluginStore(page, { plugins, files: { 'private/main.json': JSON.stringify({ home: { widgets } }), ...files } });
    await waitForAppLoaded(page, { minBooks: 1 });
    await waitForHubStartupForTest(page);
    await expect.poll(() => loadedPluginIds(page), { timeout: 30_000 }).toEqual(expect.arrayContaining(['widget-pack', 'memo-templates', ...Object.keys(plugins)]));
    await page.evaluate(() => { if (location.hash && location.hash !== '#') location.hash = '#'; });
    if (await page.evaluate(() => document.body.classList.contains('drawer-open'))) {
        await page.mouse.click(382, 400);
        await expect(page.locator('body')).not.toHaveClass(/drawer-open/);
    }
    return mock;
}
/** 本文を押して末尾へ。ここで、この端末の入力が contenteditable である事も確かめる (違えば、この spec は何も見ていない) */
async function focusEnd(page, root) {
    await page.locator(`${root} .CodeMirror`).click();
    await expect(page.locator(`${root} .CodeMirror [contenteditable="true"]`)).toBeFocused();
    await page.keyboard.press('Control+End');
}
const screenText = (page, root) => page.evaluate((r) => document.querySelector(`${r} .CodeMirror [contenteditable="true"]`).innerText.replace(/\u200b/g, ''), root);

/** 打って、待たずに閉じる手。done・cancel はボタンの id */
const press = (page, id) => page.evaluate((i) => document.getElementById(i).click(), id);
const esc = (page) => page.keyboard.press('Escape');
const back = (page) => page.evaluate(() => history.back());
async function discard(page) {
    const box = page.locator('.cfm-overlay');
    await expect(box).toContainText('変更を破棄しますか');
    await box.locator('.cfm-ok').click();
    await expect(box).toHaveCount(0);
}

// ===== 汎用の面 =====
async function openFace(page) {
    await page.locator('.mdprobe-open').click();
    await expect(page.locator(FACE)).toHaveClass(/show/);
    await expect.poll(() => page.evaluate(() => !!(window.__md && window.__md.handle))).toBe(true);
    await focusEnd(page, FACE);
}
const bootFace = (page) => boot(page, { widgets: [{ id: 'mdprobe-w', span: 12 }], plugins: { mdprobe: PROBE } });
const faceLog = (page) => page.evaluate(() => window.__md.log);
/** 遅れて届く知らせが在れば届き終わるまで、画面の時計で待ってから順を読む (閉じた後の話＝直しの有無を隠さない) */
const lateLog = (page) => page.evaluate(() => new Promise((r) => { setTimeout(() => r(window.__md.log), 200); }));
const faceClosed = (page) => expect(page.locator(FACE)).not.toHaveClass(/show/);

test.describe('打ってすぐ閉じる・離れる (イシュー#1055)', () => {
    test.describe('汎用の面', () => {
        for (const [name, close] of [['完了', (p) => press(p, 'md-face-fs-done')], ['Esc', esc], ['戻る', back]]) {
            test(`${name}: 足した字が onDone に渡り、閉じた後に onChange は届かない`, async ({ page }) => {
                await bootFace(page);
                await openFace(page);
                await page.keyboard.type(ADD);
                await close(page);
                await faceClosed(page);
                const log = await lateLog(page);
                expect(log.slice(-2)).toEqual([`done:${OLD}${ADD}`, 'close']);
                expect(log.filter((l) => l.startsWith('done:'))).toHaveLength(1);
            });
        }

        test('キャンセル: 破棄の確認が出る。破棄すると元の本文に戻り、onDone は呼ばれない', async ({ page }) => {
            await bootFace(page);
            await openFace(page);
            await page.keyboard.type(ADD);
            await press(page, 'md-face-fs-cancel');
            await discard(page);
            await faceClosed(page);
            const log = await lateLog(page);
            expect(log.slice(-2)).toEqual([`change:${OLD}`, 'close']);
            expect(log.filter((l) => l.startsWith('done:'))).toEqual([]);
        });

        test('handle.getValue() に足した字が在る。handle.close() は onChange を onClose より前に届ける', async ({ page }) => {
            await bootFace(page);
            await openFace(page);
            await page.keyboard.type(ADD);
            expect(await page.evaluate(() => window.__md.handle.getValue())).toBe(OLD + ADD);
            await page.keyboard.type('2');
            await page.evaluate(() => { window.__md.handle.close(); });
            await faceClosed(page);
            expect((await lateLog(page)).slice(-2)).toEqual([`change:${OLD}${ADD}2`, 'close']);
        });

        test('プラグインの無効化: onChange (足した字つき) が onClose より前に届く', async ({ page }) => {
            await bootFace(page);
            await openFace(page);
            await page.keyboard.type(ADD);
            await page.evaluate(() => { window.bookshelf.togglePlugin('mdprobe', false); });
            await faceClosed(page);
            expect((await lateLog(page)).slice(-2)).toEqual([`change:${OLD}${ADD}`, 'close']);
        });
    });

    test.describe('変換の途中', () => {
        test.skip(({ browserName }) => browserName !== 'chromium', '変換は CDP で入れる (chromium だけ)');
        // 開いた直後は焦点が一度外れて戻り、変換がそこで切れる＝焦点の出入りが止まってから変換を始める
        const focusSettled = (page) => page.evaluate((root) => new Promise((resolve) => {
            const el = document.querySelector(`${root} .CodeMirror [contenteditable="true"]`);
            let t;
            const arm = () => { clearTimeout(t); t = setTimeout(() => { if (document.activeElement === el) { el.removeEventListener('blur', arm); el.removeEventListener('focus', arm); resolve(); } }, 300); };
            el.addEventListener('blur', arm); el.addEventListener('focus', arm);
            arm();
        }), FACE);
        const compose = (cdp, text) => cdp.send('Input.imeSetComposition', { text, selectionStart: text.length, selectionEnd: text.length });

        test('完了: 未確定の字も1回だけ渡る', async ({ page }) => {
            await bootFace(page);
            await openFace(page);
            await focusSettled(page);
            const cdp = await page.context().newCDPSession(page);
            await compose(cdp, 'にほん');
            await press(page, 'md-face-fs-done');
            await faceClosed(page);
            expect((await lateLog(page)).slice(-2)).toEqual([`done:${OLD}にほん`, 'close']);
        });

        test('キャンセル→「編集を続ける」→ 続けて打つ: 欠けない・二重にならない', async ({ page }) => {
            await bootFace(page);
            await openFace(page);
            await focusSettled(page);
            const cdp = await page.context().newCDPSession(page);
            await compose(cdp, 'にほん');
            await press(page, 'md-face-fs-cancel');
            const box = page.locator('.cfm-overlay');
            await expect(box).toContainText('変更を破棄しますか');
            await box.locator('.cfm-cancel').click();
            await expect(box).toHaveCount(0);
            await focusEnd(page, FACE);
            await page.keyboard.type('つづき');
            expect(await screenText(page, FACE)).toBe(`${OLD}にほんつづき`);
            await press(page, 'md-face-fs-done');
            await faceClosed(page);
            expect((await faceLog(page)).slice(-2)).toEqual([`done:${OLD}にほんつづき`, 'close']);
        });

        test('途中で handle.getValue() を読んでも、続けて確定した字が二重にならない', async ({ page }) => {
            await bootFace(page);
            await openFace(page);
            await focusSettled(page);
            const cdp = await page.context().newCDPSession(page);
            await compose(cdp, 'にほん');
            expect(await page.evaluate(() => window.__md.handle.getValue())).toBe(OLD); // 途中の字は含まない
            await compose(cdp, 'にほんご');
            await cdp.send('Input.insertText', { text: '日本語' });
            await press(page, 'md-face-fs-done');
            await faceClosed(page);
            expect((await faceLog(page)).slice(-2)).toEqual([`done:${OLD}日本語`, 'close']);
        });
    });

    test.describe('ピン留めメモ', () => {
        const LS_KEY = 'bookshelf_pinnedMemo_v1';
        const local = (page) => page.evaluate((k) => localStorage.getItem(k), LS_KEY);
        const remote = (mock) => JSON.parse(mock.store.get(PIN_FILE)).text;
        async function openPin(page) {
            const mock = await boot(page, { widgets: [{ id: 'pinned-memo', span: 12, config: { memo: 'main' } }], files: { [PIN_FILE]: JSON.stringify({ v: 1, text: OLD, at: '2026-12-19T00:00:00.000Z' }) } });
            const card = page.locator('#dashboard-grid .dashboard-widget[data-widget-id^="pinned-memo"]').first();
            await expect(card.locator('.wp-pm-view')).toContainText(OLD, { timeout: 20_000 });
            await reopen(page, card);
            return { mock, card };
        }
        async function reopen(page, card) {
            await openPinnedMemoMenuEdit(page, card);
            await expect(page.locator(FACE)).toHaveClass(/show/);
            await focusEnd(page, FACE);
        }

        test('キャンセルして破棄した字は、次に書いて保存した後も保存先に残らない', async ({ page, browserName }) => {
            test.skip(browserName !== 'chromium', '保存先へ送る約5秒を待つ＝chromium だけ (破棄が効く事は汎用の面の件が両方で見る)');
            const { mock, card } = await openPin(page);
            await page.keyboard.type(ADD);
            await press(page, 'md-face-fs-cancel');
            await discard(page);
            await faceClosed(page);
            await reopen(page, card);
            await page.keyboard.type('の続き');
            await press(page, 'md-face-fs-done');
            await faceClosed(page);
            await expect.poll(() => remote(mock), { timeout: 20_000 }).toBe(`${OLD}の続き`);
        });

        test('打ってすぐ再読込しても、足した字が端末と保存先に残る', async ({ page }) => {
            const { mock } = await openPin(page);
            await page.keyboard.type(ADD);
            await page.reload();
            expect(await local(page)).toBe(OLD + ADD);
            await expect.poll(() => remote(mock), { timeout: 30_000 }).toBe(OLD + ADD);
        });
    });

    test.describe('長文メモ', () => {
        const remote = (mock) => mock.store.get(MEMO_FILE);
        async function openMemo(page) {
            const mock = await boot(page, { files: { [MEMO_FILE]: `---\ntitle: テスト漫画 1\n---\n\n${OLD}\n` } });
            await openBookMemoInAppEditor(page, MEMO_ASIN);
            await expect(page.locator(MEMO)).toHaveClass(/show/);
            await waitForBookMemoEditor(page);
            await focusEnd(page, MEMO);
            return mock;
        }
        for (const [name, close] of [['←', (p) => press(p, 'book-memo-fs-back')], ['Esc', esc], ['戻る', back]]) {
            test(`${name}: 保存先に書かれた本文に足した字が在る`, async ({ page }) => {
                const mock = await openMemo(page);
                await page.keyboard.type(ADD);
                await close(page);
                await expect(page.locator(MEMO)).not.toHaveClass(/show/);
                await expect.poll(() => remote(mock), { timeout: 20_000 }).toContain(ADD); // 閉じるのは送信の終わりを待たない (イシュー#1173)
            });
        }

        test('開いた時の中身に戻す: 打ってすぐ押しても確かめの箱が出る。戻した字は本文にも保存先にも無い', async ({ page }) => {
            const mock = await openMemo(page);
            await page.keyboard.type(ADD);
            await press(page, 'book-memo-revert');
            const box = page.locator('.cfm-overlay');
            await expect(box).toContainText('開いてから書いた分が、全部消えます');
            await box.locator('.cfm-ok').click();
            await expect.poll(() => getBookMemoValue(page)).not.toContain(ADD);
            await press(page, 'book-memo-fs-back');
            await expect(page.locator(MEMO)).not.toHaveClass(/show/);
            await page.waitForTimeout(1500); // 「届かない」を見るための間
            expect(await getBookMemoValue(page)).toBe(null);
            expect(remote(mock)).toContain(OLD);
            expect(remote(mock)).not.toContain(ADD);
        });

        test('打ってすぐテンプレートを入れても、足した字が残る', async ({ page }) => {
            await openMemo(page);
            const before = (await getBookMemoValue(page)).length;
            await page.keyboard.type(ADD);
            await page.evaluate(() => {
                document.getElementById('book-memo-tpl-item').click();
                document.querySelector('.book-memo-tpl-row').click();
            });
            await expect.poll(async () => (await getBookMemoValue(page)).length).toBeGreaterThan(before + ADD.length); // テンプレートが入った
            expect(await getBookMemoValue(page)).toContain(ADD);
        });
    });

    test.describe('記事の文章ブロック', () => {
        const drafts = (page) => page.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith('bookshelf_art_draft_')).map((k) => localStorage.getItem(k)).join('\n'));
        const remote = (mock) => mock.store.get(ART_FILE) || '';
        /** 残っている字の全部。離れる時の送りが先に届くと端末の下書きは消える決まり＝端末と保存先の両方を読む */
        const kept = async (page, mock) => `${await drafts(page)}\n${remote(mock)}`;
        async function openText(page) {
            const mock = await boot(page);
            await page.evaluate(() => window.bookshelf.openPublishPagesModal());
            await page.locator('#art-new').click();
            await expect(page.locator('#art-edit-view')).toBeVisible();
            await addBlock(page, 'text');
            await waitForArtTextFsEditor(page);
            await focusEnd(page, ART);
            return mock;
        }

        test('完了: 足した字が下書きに在る', async ({ page }) => {
            await openText(page);
            await page.keyboard.type(ADD);
            await press(page, 'art-fs-done');
            await expect.poll(() => drafts(page)).toContain(ADD);
        });

        test('キャンセル: 破棄の確認が出る。破棄した字は下書きに残らない', async ({ page }) => {
            const mock = await openText(page);
            await page.keyboard.type(ADD);
            await press(page, 'art-fs-cancel');
            await discard(page);
            await expect(page.locator(ART)).toBeHidden();
            await page.reload(); // 離れる時に、残った予約があれば全部書かれる
            expect(await kept(page, mock)).not.toContain(ADD);
        });

        test('キャンセルして破棄した字は、次に書いて保存した後も下書きと保存先に残らない', async ({ page, browserName }) => {
            test.skip(browserName !== 'chromium', '保存先へ送る約10秒を待つ＝chromium だけ (破棄が効く事は上の件が両方で見る)');
            const mock = await openText(page);
            await page.keyboard.type(ADD);
            await press(page, 'art-fs-cancel');
            await discard(page);
            await addBlock(page, 'text');
            await waitForArtTextFsEditor(page);
            await focusEnd(page, ART);
            await page.keyboard.type('書き直し');
            await press(page, 'art-fs-done');
            await expect.poll(() => remote(mock), { timeout: 30_000 }).toContain('書き直し');
            expect(remote(mock)).not.toContain(ADD);
            expect(await drafts(page)).not.toContain(ADD);
        });

        test('打ってすぐ再読込しても、足した字が残る', async ({ page }) => {
            const mock = await openText(page);
            await page.keyboard.type(ADD);
            await page.reload();
            expect(await kept(page, mock)).toContain(ADD);
        });
    });
});
