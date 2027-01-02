// イシュー#1173: 読書ノートは自動で保存する (「キャンセル」「完了」は無い)。書いた字が、読み直し・タブを閉じる・Esc・戻る・「←」の
// どれでも消えない事と、上の帯・「…」・状態の字・暗い配色・名前を、幅390 と 1280 で見る。
// 保存先は模擬のハブ。時間は page.clock で進める (読み直しとタブを閉じるのは本物の操作)。
// 幅390 は Android の UA にして、スマホの入力 (CodeMirror の contenteditable・約80ms 後にまとめて写る) を insertText で通す (#1055・#1157)。
// 保存の決まり (食い違い・書きかけの持ち主など) は tests/unit/book-memo-autosave-1173.test.js、2台の食い違いは book-memo-two-device-1157.spec.js。
import { test, expect } from './helpers/test-base.js';
import { bootAppForTest, seedLibraryOnceForTest } from './helpers/gate-setup.js';
import { bootWithPluginStore, loadedPluginIds } from './helpers/plugin-store.js';
import { createHubStateForTest, seedHubDataForTest, seedHubLoginForTest, mockHubForTest, waitForHubStartupForTest, hubStoreForTest } from './helpers/gate-hub.js';
import { stubFolderPickerForTest, seedLocalLibraryOnceForTest, seedLocalFolderForTest, connectLocalFolderForTest } from './helpers/gate-local.js';
import { waitForBookMemoEditor, getBookMemoValue, closeBookMemo, pressBookMemoBack, pickBookMemoMore, bookMemoStatus, bookMemoActButton, waitForBookMemoSaved } from './helpers/book-memo.js';

const ANDROID_UA = 'Mozilla/5.0 (Linux; Android 14; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Mobile Safari/537.36';
const ASIN = 'B000000001';
const PATH = `private/books/${ASIN}__フィクスチャの本_1.md`;
const NOTES = 'private/notes.json';
const AUTOSAVE_MS = 10_000; // js/bookshelf.js の ART_REMOTE_FLUSH_DEBOUNCE_MS
const OLD = '前の行';

const memo = (page) => page.locator('#book-memo-modal');
const memoBtn = (page) => page.locator(`#book-detail-pane .memo-file-btn[data-asin="${ASIN}"]`);
const confirmBox = (page) => page.locator('.cfm-overlay');
const toastOf = (page, text) => page.locator('.toast', { hasText: text });
const expectClosed = (page) => expect(memo(page)).not.toHaveClass(/show/);
const bodyOf = (text) => (text == null ? null : text.replace(/^---\n[\s\S]*?\n---\n*/, '').trim());

/** 模擬のハブ1つ。seed = 初めから在る読書ノートの本文 (null なら無い)。標準のテンプレートは外しておく (「…」の項目を1つにするため) */
function makeHub(seed) {
    const hub = createHubStateForTest();
    seedHubDataForTest(hub, { exportDate: '2026-11-01T00:00:00.000Z' });
    const put = (path, content) => { hub.seq += 1; hub.files.set(path, { content, etag: `"v${hub.seq}"` }); };
    const settings = JSON.parse(hub.files.get('private/settings.json').content);
    put('private/settings.json', JSON.stringify({ ...settings, disabledPlugins: ['memo-templates'] }));
    const notes = JSON.parse(hub.files.get(NOTES).content);
    const own = { memo: '', rating: 0, ...(notes.notes[ASIN] || {}) };
    delete own.hasDetailMemo;
    if (seed != null) { put(PATH, seed); own.hasDetailMemo = true; }
    notes.notes[ASIN] = own;
    put(NOTES, JSON.stringify(notes));
    const store = hubStoreForTest(hub);
    return {
        hub,
        body: () => (hub.files.has(PATH) ? bodyOf(hub.files.get(PATH).content) : null),
        mark: () => !!(JSON.parse(hub.files.get(NOTES).content).notes[ASIN] || {}).hasDetailMemo,
        memoWrites: () => store.writes.filter((w) => w.path.startsWith('private/books/')).length,
    };
}

/** 打った字がエディタの値に写り、自動の保存の予約が入った所まで待つ。スマホの入力は約80ms 遅れて写るので、
 *  待たずに時計を進めると、進めた後に予約が入り「10秒たった」を見ていない事になる */
const typed = (page) => expect(bookMemoStatus(page)).toHaveText('保存中');

const inFlight = new WeakMap(); // page → 途中の読書ノートの通信
function watchMemoRequests(page) {
    const set = new Set();
    inFlight.set(page, set);
    page.on('request', (r) => { if (decodeURIComponent(r.url()).includes('/private/books/')) set.add(r); });
    for (const ev of ['requestfinished', 'requestfailed']) page.on(ev, (r) => set.delete(r));
    page.on('load', () => set.clear()); // 読み直しで切れた分
}

/** 同じ保存先で起動し、本の詳細を開いた所まで (2つ目のタブも同じ道) */
async function start(page, h) {
    watchMemoRequests(page);
    await seedHubLoginForTest(page, h.hub, { method: 'hub', library: false });
    await mockHubForTest(page, h.hub);
    await page.clock.install();
    await bootAppForTest(page);
    await waitForHubStartupForTest(page);
}
async function openMemo(page) {
    if (!await memoBtn(page).isVisible()) await page.evaluate((a) => { location.hash = `#book/${a}`; }, ASIN);
    await memoBtn(page).click();
    await expect(memo(page)).toHaveClass(/show/);
    await waitForBookMemoEditor(page);
}
async function boot(page, { seed = OLD } = {}) {
    const h = makeHub(seed);
    await start(page, h);
    await openMemo(page);
    return h;
}

/** 本文の終わりに、人と同じ道で字を入れる。入れた後は待たない */
async function write(page, text) {
    await page.locator('#book-memo-modal .CodeMirror').click();
    await page.keyboard.press('Control+End');
    if (page.viewportSize().width < 900) await page.keyboard.insertText(text);
    else await page.keyboard.type(text);
}
/** 時計を進める。通信の途中で進めると、その通信が時間切れ (10秒) になるので、読書ノートの通信が済んでから進める */
async function pass(page, ms) {
    await expect.poll(() => inFlight.get(page).size, { message: '読書ノートの通信が済む' }).toBe(0);
    await page.clock.fastForward(ms);
}

/** ちょうど22字 */
const line = (mark) => `${mark}に書いた字がどの閉じ方でも残る事を見る行`.padEnd(22, 'ん').slice(0, 22);

const EXITS = {
    '読み直す': async (page) => { await page.reload(); await waitForHubStartupForTest(page); return page; },
    'タブを閉じて開く': async (page, h) => {
        const gone = page.waitForEvent('close');
        const context = page.context();
        await page.close({ runBeforeUnload: true });
        await gone;
        const next = await context.newPage();
        await start(next, h);
        return next;
    },
    'Esc': async (page) => { await page.keyboard.press('Escape'); await expectClosed(page); return page; },
    '戻る': async (page) => { await page.goBack(); await expectClosed(page); return page; },
    '「←」': async (page) => { await pressBookMemoBack(page); await expectClosed(page); return page; },
};

for (const [width, height] of [[390, 844], [1280, 800]]) {
    test.describe(`読書ノートの自動の保存・幅${width} (イシュー#1173)`, () => {
        test.use({
            viewport: { width, height },
            hasTouch: width < 900,
            userAgent: async ({ browserName, userAgent }, use) => { await use(width < 900 && browserName === 'chromium' ? ANDROID_UA : userAgent); },
        });

        for (const [name, leave] of Object.entries(EXITS)) {
            test(`1: 22字書いて 0秒・1秒・15秒の後に「${name}」→ 開き直すと字が残り、保存先にも届く`, async ({ page }) => {
                const h = await boot(page);
                let now = page;
                const wrote = [];
                for (const [mark, ms] of [['零秒', 0], ['一秒', 1000], ['十五秒', 15_000]]) {
                    const text = line(mark);
                    expect([...text]).toHaveLength(22);
                    await write(now, `\n${text}`);
                    wrote.push(text);
                    if (ms) { await typed(now); await pass(now, ms); }
                    now = await leave(now, h);
                    await openMemo(now);
                    for (const t of wrote) await expect.poll(() => getBookMemoValue(now), { message: `${mark}の後` }).toContain(t);
                    expect(await getBookMemoValue(now)).toContain(OLD);
                    await pass(now, AUTOSAVE_MS + 500); // 開き直した時に残っていた書きかけは、ここで送られる
                    await waitForBookMemoSaved(now);
                    expect(h.body()).toBe([OLD, ...wrote].join('\n'));
                }
                await expect(now.locator('#memo-conflict-dialog')).toHaveCount(0);
            });
        }

        test('2: つながらない時は状態の字と［もう一度保存］が出て、英語の原文は出ない。通信が戻ると送れて「保存済み」になる', async ({ page, context }) => {
            const h = await boot(page);
            await write(page, 'と足した字');
            await expect(bookMemoStatus(page)).toHaveText('保存中');
            let down = true;
            await page.route((u) => u.href.startsWith('https://mockhub.test/'), (r) => (down ? r.abort('internetdisconnected') : r.fallback()));
            await context.setOffline(true);
            await pass(page, AUTOSAVE_MS + 500);
            await expect(bookMemoStatus(page)).toHaveText('保存できませんでした', { timeout: 30_000 });
            await expect(bookMemoActButton(page)).toHaveText('もう一度保存');
            await expect(bookMemoActButton(page)).toBeVisible();
            // 帯と知らせの字 (title も) に、英語の原文が無い
            const words = await page.evaluate(() => [...document.querySelectorAll('#book-memo-fs-hd, #book-memo-fs-hd [title], .toast')].map((e) => `${e.textContent} ${e.getAttribute('title') || ''}`).join(' '));
            expect(words).toContain('通信を確かめてください');
            expect(words.replace(/GitHub|Asayake|AsayakeBookshelf/g, '')).not.toMatch(/[A-Za-z]{3,}/);
            // まだ戻っていない時に押しても、同じ字のまま。打てるまま
            await bookMemoActButton(page).click();
            await expect(bookMemoStatus(page)).toHaveText('保存できませんでした', { timeout: 30_000 });
            await write(page, '・続き');
            expect(h.body()).toBe(OLD);
            down = false;
            await context.setOffline(false);
            await waitForBookMemoSaved(page, 8000); // 時計は進めない＝次の自動の保存 (10秒後) でなく、通信が戻った知らせで送られる
            await expect(bookMemoActButton(page)).toBeHidden();
            expect(h.body()).toBe(`${OLD}と足した字・続き`);
        });

        test('2b: 届かないまま閉じると、閉じた後に知らせが残り、［もう一度保存］で送れる', async ({ page }) => {
            const h = await boot(page);
            h.hub.failWrites = true;
            await write(page, 'と足した字');
            await closeBookMemo(page);
            const t = toastOf(page, '保存できませんでした。通信を確かめてください。');
            await expect(t).toBeVisible({ timeout: 30_000 });
            await pass(page, 60_000);
            await expect(t).toBeVisible(); // 時間では消えない
            h.hub.failWrites = false;
            await t.getByRole('button', { name: 'もう一度保存' }).click();
            await expect.poll(() => h.body()).toBe(`${OLD}と足した字`);
            await expect(t).toHaveCount(0);
        });

        test('3: 1字も変えずに閉じると、ファイルも印も付かない。在る読書ノートも書き直さない', async ({ page }) => {
            const h = await boot(page, { seed: null });
            expect((await getBookMemoValue(page)).trim()).not.toBe(''); // 初めの本文 (ひな形) は入っている
            await pass(page, 15_000);
            await closeBookMemo(page);
            await pass(page, 15_000);
            await page.waitForTimeout(500); // 「送らない」を見るための間
            expect(h.memoWrites()).toBe(0);
            expect(h.body()).toBe(null);
            expect(h.mark()).toBe(false);
            await expect(memoBtn(page)).toHaveText(/読書ノートを書く/);
        });

        test('3b: 在る読書ノートを開いて1字も変えずに閉じると、書き込みは0回', async ({ page }) => {
            const h = await boot(page);
            await pass(page, 15_000);
            await closeBookMemo(page);
            await pass(page, 15_000);
            await page.waitForTimeout(500);
            expect(h.memoWrites()).toBe(0);
            expect(h.body()).toBe(OLD);
        });

        test('4: ［開いた時の中身に戻す］で、エディタも保存先も元に戻る。1字も変えていない時は箱が出ず知らせだけ', async ({ page }) => {
            const h = await boot(page);
            await pickBookMemoMore(page, 'revert');
            await expect(toastOf(page, '変えた所はありません')).toBeVisible();
            await expect(confirmBox(page)).toHaveCount(0);

            await write(page, 'と足した字');
            await typed(page);
            await pass(page, AUTOSAVE_MS + 500);
            await waitForBookMemoSaved(page);
            expect(h.body()).toBe(`${OLD}と足した字`);
            // 箱を「キャンセル」で閉じれば何も変わらない
            await pickBookMemoMore(page, 'revert');
            await confirmBox(page).locator('.cfm-cancel').click();
            await expect(confirmBox(page)).toHaveCount(0);
            expect(await getBookMemoValue(page)).toBe(`${OLD}と足した字`);

            await pickBookMemoMore(page, 'revert');
            await confirmBox(page).locator('.cfm-ok').click();
            await expect.poll(() => getBookMemoValue(page)).toBe(OLD);
            await pass(page, AUTOSAVE_MS + 500);
            await expect.poll(() => h.body()).toBe(OLD);
            await waitForBookMemoSaved(page);
        });

        test('4b: 開いた時に無かった読書ノートは、戻すと印が外れて［読書ノートを書く］に戻る', async ({ page }) => {
            const h = await boot(page, { seed: null });
            const first = await getBookMemoValue(page);
            await write(page, '書き始めた字');
            await typed(page);
            await pass(page, AUTOSAVE_MS + 500);
            await waitForBookMemoSaved(page);
            expect(h.body()).toContain('書き始めた字');
            await expect.poll(() => h.mark()).toBe(true);
            await pickBookMemoMore(page, 'revert');
            await confirmBox(page).locator('.cfm-ok').click();
            await expect.poll(() => getBookMemoValue(page)).toBe(first);
            await closeBookMemo(page);
            await expect.poll(() => h.body()).toBe('');
            await expect.poll(() => h.mark()).toBe(false);
            await expect(memoBtn(page)).toHaveText(/読書ノートを書く/);
        });

        test('5: 空にして閉じると、印が外れて［読書ノートを書く］に戻る', async ({ page }) => {
            const h = await boot(page);
            expect(h.mark()).toBe(true);
            await page.locator('#book-memo-modal .CodeMirror').click();
            // 1行だけなので、行の終わりから頭までを選んで消す (iPhone の UA では、エディタの Control+a は「全部選ぶ」でなく行の頭へ動く)
            await page.keyboard.press('End');
            await page.keyboard.press('Shift+Home');
            await page.keyboard.press('Backspace');
            await expect.poll(() => getBookMemoValue(page)).toBe('');
            await closeBookMemo(page);
            await expect.poll(() => h.body()).toBe('');
            await expect.poll(() => h.mark()).toBe(false);
            await expect(memoBtn(page)).toHaveText(/読書ノートを書く/);
        });

        test('6: 帯はプレビューの間も、並べて表示と全画面の間 (幅1280) も出たままで、押せる', async ({ page }) => {
            await boot(page);
            const hdOk = () => page.evaluate(() => {
                const hd = document.getElementById('book-memo-fs-hd');
                const r = hd.getBoundingClientRect();
                const hit = ['book-memo-fs-back', 'book-memo-more-btn'].every((id) => {
                    const b = document.getElementById(id).getBoundingClientRect();
                    const e = document.elementFromPoint(b.x + b.width / 2, b.y + b.height / 2);
                    return !!e && !!e.closest(`#${id}`);
                });
                const col = document.querySelector('#book-memo-modal .editor-toolbar').getBoundingClientRect();
                return { top: Math.round(r.top), height: Math.round(r.height), hit, above: col.top >= r.bottom - 0.5 };
            });
            const want = { top: 0, height: 52, hit: true, above: true };
            expect(await hdOk()).toEqual(want);
            for (const cls of width < 900 ? ['preview'] : ['preview', 'side-by-side', 'fullscreen']) {
                const b = memo(page).locator(`.editor-toolbar button.${cls}`);
                await b.click();
                await expect(b, cls).toHaveClass(/active/);
                expect(await hdOk(), cls).toEqual(want);
                await b.click();
                if (cls === 'side-by-side') { // 並べて表示は全画面も入れる (EasyMDE)。次の確かめの前に戻す
                    const fs = memo(page).locator('.editor-toolbar button.fullscreen');
                    if (/active/.test(await fs.getAttribute('class') || '')) await fs.click();
                }
            }
            await closeBookMemo(page);
        });

        test('7: 暗い配色で、書く所・書式の列・帯・「…」に白い地が無く、書く所の地は面の地と同じ', async ({ page }) => {
            await page.addInitScript(() => localStorage.setItem('plugin-dark-theme:on', '1'));
            await bootWithPluginStore(page, { files: { 'private/books/B0PS000001__テスト漫画_1.md': '## 要点\n\n- ふつうの字の行\n' } });
            await expect.poll(() => loadedPluginIds(page), { timeout: 30_000 }).toContain('dark-theme');
            await expect(page.locator('body')).toHaveClass(/plugin-dark/);
            await page.evaluate(() => { location.hash = '#book/B0PS000001'; });
            await page.locator('#book-detail-pane .memo-file-btn').click();
            await waitForBookMemoEditor(page);
            if (width >= 900) await memo(page).locator('.editor-toolbar button.side-by-side').click();
            await page.locator('#book-memo-more-btn').click();
            await expect(page.locator('#book-memo-more-menu')).toBeVisible();
            const look = () => page.evaluate((wide) => {
                const rgba = (c) => (c.match(/[\d.]+/g) || []).map(Number);
                const lum = ([r, g, b]) => (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
                // 透けている物は、下に在る物の地まで辿る
                const ground = (el) => { for (let e = el; e; e = e.parentElement) { const c = rgba(getComputedStyle(e).backgroundColor); if (c.length === 3 || c[3] > 0.5) return c.slice(0, 3); } return [255, 255, 255]; };
                const probe = document.createElement('i'); probe.style.background = 'var(--panel)';
                document.getElementById('book-memo-modal').append(probe);
                const panel = rgba(getComputedStyle(probe).backgroundColor).slice(0, 3).join(); probe.remove();
                const list = ['#book-memo-fs-hd', '#book-memo-more-menu', '#book-memo-modal .editor-toolbar', '#book-memo-modal .CodeMirror', '#book-memo-modal .CodeMirror-line', ...(wide ? ['#book-memo-modal .editor-preview-side'] : [])];
                const bright = list.filter((s) => lum(ground(document.querySelector(s))) > 0.3);
                const darkText = ['#book-memo-fs-title', '#book-memo-modal .CodeMirror-line span'].filter((s) => lum(rgba(getComputedStyle(document.querySelector(s)).color)) < 0.5);
                return { bright, darkText, samePanel: ground(document.querySelector('#book-memo-modal .CodeMirror')).join() === panel };
            }, width >= 900);
            await expect.poll(look).toEqual({ bright: [], darkText: [], samePanel: true });
        });

        test('8: 本の詳細・読書ノート・⌘K に「長文メモ」「短文メモ」の字が無い', async ({ page }) => {
            const old = /長文メモ|短文メモ/;
            const h = makeHub(OLD);
            await start(page, h);
            /** 画面に出ている字と、読み上げ・吹き出し・入力の見本の字 */
            const text = (sel) => page.evaluate((s) => [...document.querySelectorAll(s)].flatMap((r) => [r.innerText, ...[r, ...r.querySelectorAll('*')].flatMap((e) => ['aria-label', 'title', 'placeholder'].map((a) => e.getAttribute(a)))]).filter(Boolean).join('\n'), sel);
            const palette = async (q) => {
                await page.keyboard.press('Control+k');
                await page.locator('#cmdk-input').fill(q);
                await expect(page.locator('#cmdk-results .cmdk-item', { hasText: '読書ノート' }).first()).toBeVisible();
                const t = await text('#cmdk-results');
                await page.keyboard.press('Escape');
                await expect(page.locator('#cmdk-results')).toBeHidden();
                return t;
            };
            await page.evaluate((a) => { location.hash = `#book/${a}`; }, ASIN);
            await expect(memoBtn(page)).toBeVisible();
            const detail = await text('#book-detail-pane');
            expect(detail).toContain('ひとこと');
            expect(detail).toContain('読書ノート');
            expect(detail).not.toMatch(old);
            expect(await palette('読書ノート')).not.toMatch(old);
            expect(await palette('長文')).not.toMatch(old); // 前の名前で探しても、出る字は新しい名前
            await openMemo(page);
            await page.locator('#book-memo-more-btn').click();
            const face = await text('#book-memo-modal');
            expect(face).toContain('読書ノート');
            expect(face).not.toMatch(old);
        });

        test('9: 保存先が未設定の時は箱が出て、［保存先を選ぶ］で設定の「同期」へ行く', async ({ page }) => {
            await seedLibraryOnceForTest(page);
            await bootAppForTest(page);
            await page.evaluate((a) => { location.hash = `#book/${a}`; }, ASIN);
            await memoBtn(page).click();
            await expect(confirmBox(page).locator('.cfm-title')).toHaveText('読書ノートを書くには、保存先の設定が必要です。');
            await expectClosed(page);
            await confirmBox(page).getByRole('button', { name: '保存先を選ぶ', exact: true }).click();
            await expect(page.locator('#sync-method-select')).toBeVisible();
            await expect(confirmBox(page)).toHaveCount(0);
        });

        test('10: テンプレートが無い時は［テンプレートを挿入］が出ない。Esc は メニュー → 読書ノート の順に閉じる', async ({ page }) => {
            await boot(page);
            const menu = page.locator('#book-memo-more-menu');
            await page.locator('#book-memo-more-btn').click();
            await expect(menu).toBeVisible();
            await expect(menu.getByRole('menuitem')).toHaveText(['開いた時の中身に戻す']);
            await page.keyboard.press('Escape');
            await expect(menu).toBeHidden();
            await expect(memo(page)).toHaveClass(/show/);
            await page.keyboard.press('Escape');
            await expectClosed(page);
            await expect(memoBtn(page)).toBeVisible(); // 本の詳細は残る
        });

        test('11: 書式の列は左右に余白が在り、どのボタンの字もボタンの中に収まる', async ({ page }) => {
            await boot(page);
            const r = await page.evaluate(() => {
                const bar = document.querySelector('#book-memo-modal .editor-toolbar').getBoundingClientRect();
                const over = [...document.querySelectorAll('#book-memo-modal .editor-toolbar button')].filter((b) => b.getClientRects().length).filter((b) => {
                    const g = document.createRange(); g.selectNodeContents(b.querySelector('.mde-tb-lbl'));
                    const t = g.getBoundingClientRect(); const o = b.getBoundingClientRect();
                    return t.left < o.left + 1 || t.right > o.right - 1;
                }).map((b) => b.title);
                return { left: Math.round(bar.left), right: Math.round(innerWidth - bar.right), over };
            });
            const gap = width < 900 ? 16 : 24;
            expect(r).toEqual({ left: gap, right: gap, over: [] });
        });
    });
}

// 閉じた後に失敗の知らせが残っている間に、保存先や題が替わった時 (送り直しは、書いた時の保存先・本の今の題のファイルへだけ書く)
test.describe('読書ノートを閉じた後の送り直し・幅390 (イシュー#1173)', () => {
    test.use({ viewport: { width: 390, height: 844 } });
    const failed = (page) => toastOf(page, '保存できませんでした。通信を確かめてください。');
    const retry = (t) => t.getByRole('button', { name: 'もう一度保存' }).click();

    test('12: 別のフォルダを選び直した後の［もう一度保存］は、そのフォルダへ書かない。元のフォルダに戻して開き直すと届く', async ({ page, browserName }) => {
        test.skip(browserName !== 'chromium', 'この端末のフォルダは PC の Chrome/Edge だけ');
        const file = (dir, text) => page.evaluate(async ([dir, path, text]) => {
            const parts = path.split('/'); let d = await (await navigator.storage.getDirectory()).getDirectoryHandle(dir);
            for (const p of parts.slice(0, -1)) d = await d.getDirectoryHandle(p, { create: true });
            const h = await d.getFileHandle(parts.at(-1), { create: text != null });
            if (text != null) { const w = await h.createWritable(); await w.write(text); await w.close(); }
            return (await h.getFile()).text();
        }, [dir, PATH, text]);
        const pick = (dir) => page.evaluate(async (name) => {
            window.showDirectoryPicker = async () => (await navigator.storage.getDirectory()).getDirectoryHandle(name);
            await window.bookshelf.selectObsidianFolder();
        }, dir);
        await stubFolderPickerForTest(page, 'memo-a'); await seedLocalLibraryOnceForTest(page); await bootAppForTest(page);
        for (const [dir, text] of [['memo-a', OLD], ['memo-b', '別のフォルダの字']]) { await seedLocalFolderForTest(page, dir); await file(dir, text); }
        await connectLocalFolderForTest(page); await openMemo(page);
        await page.evaluate((head) => { // 読書ノートのファイルへの書き込みだけを失敗させる
            const real = FileSystemFileHandle.prototype.createWritable; window.__failMemo = true;
            FileSystemFileHandle.prototype.createWritable = function (...a) { if (window.__failMemo && this.name.startsWith(head)) throw new Error('書けない'); return real.apply(this, a); };
        }, `${ASIN}__`);
        await write(page, 'と足した字'); await closeBookMemo(page); await expect(failed(page)).toBeVisible({ timeout: 30_000 });
        await page.evaluate(() => { window.__failMemo = false; });
        await pick('memo-b'); await retry(failed(page));
        const moved = toastOf(page, '保存先が変わったため、保存できませんでした。');
        await expect.poll(async () => (await moved.count()) > 0 || (await file('memo-b')) !== '別のフォルダの字', { message: '送り直しが終わる' }).toBe(true);
        expect(await file('memo-b')).toBe('別のフォルダの字'); expect(await file('memo-a')).toBe(OLD);
        await expect(moved).toBeVisible(); // 黙って終わらない
        await expect(moved.getByRole('button')).toHaveCount(1); await expect(moved.getByRole('button', { name: '閉じる' })).toBeVisible(); // 押しても同じ失敗になる［もう一度保存］は出さない
        await pick('memo-a'); await openMemo(page); expect(await getBookMemoValue(page)).toBe(`${OLD}と足した字`); await closeBookMemo(page);
        await expect.poll(() => file('memo-a')).toBe(`${OLD}と足した字`); await expect(moved).toHaveCount(0);
        expect(await file('memo-b')).toBe('別のフォルダの字');
    });

    test('13: 題を直して移動が済んだ後の［もう一度保存］は、今の題のファイルへ書く', async ({ page }) => {
        const h = await boot(page); const NEW = `private/books/${ASIN}__直した題.md`; const at = (p) => bodyOf(h.hub.files.get(p)?.content);
        h.hub.failWrites = true; await write(page, 'と足した字'); await closeBookMemo(page); await expect(failed(page)).toBeVisible({ timeout: 30_000 });
        h.hub.failWrites = false;
        const pane = page.locator('#book-detail-pane');
        await page.locator('#app-detail .edit-mode-btn').click(); await pane.locator('.edit-title').fill('直した題'); await page.locator('#app-detail .cancel-edit-btn').click();
        await expect.poll(async () => { await pass(page, 2000); return [at(NEW), h.hub.files.has(PATH)]; }, { timeout: 30_000, intervals: [300] }).toEqual([OLD, false]); // 移動が済む
        await retry(failed(page));
        await expect.poll(() => at(NEW)).toBe(`${OLD}と足した字`); expect(h.hub.files.has(PATH)).toBe(false);
        await expect(failed(page)).toHaveCount(0);
        await openMemo(page); expect(await getBookMemoValue(page)).toBe(`${OLD}と足した字`);
    });
});
