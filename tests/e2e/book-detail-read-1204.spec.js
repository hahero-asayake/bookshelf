// イシュー#1204: 本の詳細を開くと、書いた読書ノートが整えた形でそのまま読める。上の1行・白い箱・ひとことの保存の状態も決まった形。幅390 と 1280 で見る。
// 試験の名前の頭の【】は、設計書 24 の O-8 順2 の「終わりの条件」の行:
//   【値】値は O-2 と1px 以内  【5通り】短い・長い・表だけ・まだ無い・読めない  【直後】書いて閉じた直後に、詳細の中身が新しい
//   【基本情報】長い物でも「基本情報」が同じ画面に入る  【生HTML】生の HTML が動かない  【ほかの箱】つながらない時も、ほかの箱は出る
//   【ひとこと】「保存済み」が残り、送り終わってから出る
// 保存先は模擬のハブ。何をいつ出すかの細かい組み合わせは tests/unit/detail-memo-1204.test.js・detail-note-state-1204.test.js、
// 2台の食い違いは book-memo-two-device-1157.spec.js。字の幅は書体で変わるので、ボタンは右端・上端・高さで見る。
import { test, expect } from './helpers/test-base.js';
import { bootAppForTest } from './helpers/gate-setup.js';
import { createHubStateForTest, seedHubDataForTest, seedHubLoginForTest, mockHubForTest, waitForHubStartupForTest } from './helpers/gate-hub.js';
import { waitForBookMemoEditor, setBookMemoValue, closeBookMemo } from './helpers/book-memo.js';

const ASIN = 'B000000001';
const PATH = `private/books/${ASIN}__フィクスチャの本_1.md`;
const NOTES = 'private/notes.json';
const NETWORK = '保存できませんでした。通信を確かめてください。';

const SHORT = '# 北の灯台守\n\n霧の朝の記録。\n\n## 気になった言葉\n\n灯りは、見る人が居ない夜にも要る。';
const LONG = `${SHORT}\n\n${'次に読む時は、天気の書き方を先に見る。風の向きと波の高さが、その日の出来事より先に書いてある。\n\n'.repeat(8)}[参考のページ](https://example.com/)`;
const TABLE = '| 章 | 場面 | 天気 | 風 | 波 | 覚え書き |\n|---|---|---|---|---|---|\n| 一 | 霧の朝 | 霧 | 北 | 低い | 鐘を鳴らす |\n| 二 | 返事の無い夜 | 雪 | 北西 | 高い | 灯りは消さない |';

const pane = (page) => page.locator('#book-detail-pane');
const note = (page) => pane(page).locator('[data-section="long-memo"]');
const noteBody = (page) => note(page).locator('[data-note-body]');
const noteState = (page) => note(page).locator('[data-note-state]');
const editBtn = (page) => note(page).locator('[data-note-act] .memo-file-btn');
const writeBtn = (page) => noteBody(page).locator('.memo-file-btn');
const more = (page) => note(page).locator('.bd-note-more');
const memoBox = (page) => pane(page).locator('.note-textarea');
const memoState = (page) => pane(page).locator('.save-note-status');
const section = (page, id) => pane(page).locator(`[data-section="${id}"]`);
const rect = (loc) => loc.evaluate((e) => { const b = e.getBoundingClientRect(); return { left: b.left, top: b.top, right: b.right, bottom: b.bottom, width: b.width, height: b.height }; });
const near = (got, want, name) => expect(Math.abs(got - want), `${name}: ${got} (決まり ${want})`).toBeLessThanOrEqual(1);
const scrollPane = (page, to) => pane(page).evaluate((p, y) => { p.scrollTop = y === 'end' ? p.scrollHeight : y; }, to);
/** 節の頭を、送る所の上端まで送る */
const toTop = (page, id) => pane(page).evaluate((p, s) => { p.scrollTop += p.querySelector(`[data-section="${s}"]`).getBoundingClientRect().top - p.getBoundingClientRect().top; }, id);

/** seed = 読書ノートの本文 (null なら無い・印も付けない)。net = 読書ノートのファイルと、まとめ保存への通信のつまみ */
async function open(page, seed) {
    const hub = createHubStateForTest();
    seedHubDataForTest(hub, { exportDate: '2026-11-01T00:00:00.000Z' });
    const put = (path, content) => { hub.seq += 1; hub.files.set(path, { content, etag: `"v${hub.seq}"` }); };
    const notes = JSON.parse(hub.files.get(NOTES).content);
    notes.notes[ASIN] = { memo: '', rating: 0 };
    if (seed != null) { put(PATH, seed); notes.notes[ASIN].hasDetailMemo = true; }
    put(NOTES, JSON.stringify(notes));
    await page.addInitScript(() => localStorage.setItem('bookshelf.flag.syncRetryDelaysMs', '[200,60000]')); // 1回だけ自動で送り直し、その後は止まったまま
    await seedHubLoginForTest(page, hub, { method: 'hub', library: false });
    await mockHubForTest(page, hub);
    const net = { failRead: false, failWrite: false, hold: null, reads: 0 };
    await page.route('https://mockhub.test/**', async (route) => {
        const m = route.request().method(); const url = decodeURIComponent(route.request().url());
        if (m === 'GET' && url.includes('/private/books/')) { net.reads += 1; if (net.failRead) return route.abort(); }
        if (m !== 'GET' && /\/data\b/.test(url)) { if (net.hold) await net.hold; if (net.failWrite) return route.abort(); }
        return route.fallback();
    });
    await bootAppForTest(page);
    await waitForHubStartupForTest(page);
    return { hub, net, show: async () => { await page.evaluate((a) => { location.hash = `#book/${a}`; }, ASIN); await expect(pane(page).locator('.bd-title')).toBeVisible(); } };
}
const memoOf = (hub) => JSON.parse(hub.files.get(NOTES).content).notes[ASIN].memo;
const noteOf = (hub) => hub.files.get(PATH)?.content || '';
function holdWrites(net) { let release; net.hold = new Promise((r) => { release = r; }); return () => { net.hold = null; release(); }; }
async function writeNote(page, text) {
    await note(page).locator('.memo-file-btn').click();
    await waitForBookMemoEditor(page);
    await setBookMemoValue(page, text);
    await closeBookMemo(page);
}

for (const [width, height] of [[390, 844], [1280, 800]]) {
    const sp = width === 390;
    test.describe(`本の詳細で読書ノートを読む・幅${width}`, () => {
        test.use({ viewport: { width, height } });

        test('【値】上の1行・白い箱・［編集］2つの位置が決まりと1px以内', async ({ page }) => {
            const { show } = await open(page, SHORT);
            await show();
            await expect(noteBody(page)).toContainText('霧の朝の記録。');
            const edit = await rect(page.locator('#app-detail .edit-mode-btn'));
            near(edit.height, 36, '［本の情報を編集］の高さ'); near(edit.top, 8, '［本の情報を編集］の上端'); near(edit.right, sp ? 374 : 1230, '［本の情報を編集］の右端');
            await expect(page.locator('#app-detail .edit-mode-btn')).toHaveText('本の情報を編集');
            const back = page.locator('#mobile-detail-back'); const close = page.locator('#book-detail-pc-close');
            if (sp) {
                near((await rect(page.locator('#app-detail .bd-hd'))).height, 52, '帯の高さ');
                const b = await rect(back); near(b.width, 44, '「←」の押せる幅'); near(b.height, 44, '「←」の押せる高さ');
                const i = await rect(back.locator('svg')); near(i.left, 16, '「←」の絵の左端'); near(i.width, 20, '「←」の絵の幅'); near((i.top + i.bottom) / 2, 25.5, '「←」の絵の中心');
                await expect(close).toBeHidden();
            } else {
                const c = await rect(close); near(c.left, 1238, '× の左端'); near(c.right, 1270, '× の右端'); near((c.top + c.bottom) / 2, 26, '× の中心');
                await expect(back).toBeHidden();
            }
            near((await rect(pane(page).locator('.bd-cover'))).top, sp ? 64 : 54, '表紙の上端');
            for (const s of ['bookshelves', 'short-memo', 'long-memo', 'basic-info']) {
                const b = await rect(section(page, s)); near(b.left, sp ? 16 : 977, `${s} の箱の左端`); near(b.width, sp ? 358 : 287, `${s} の箱の幅`);
            }
            for (const b of [editBtn(page), pane(page).locator('.bd-readdate-edit')]) {
                const r = await rect(b); near(r.right, sp ? 361.8 : 1251.8, '［編集］の右端'); near(r.height, 36, '［編集］の高さ');
                await expect(b).toHaveText('編集');
            }
            await expect(section(page, 'basic-info')).toContainText('購入日');
        });

        test('【値】一番下まで送っても、上の1行 (戻る・編集・×) は動かずに見える。編集中の ✓ も同じ (#453)', async ({ page }) => {
            const { show } = await open(page, LONG);
            await show();
            await expect(more(page)).toBeVisible();
            await more(page).click(); // 送れる長さにする
            const head = page.locator('#app-detail .edit-mode-btn'); const leave = page.locator(sp ? '#mobile-detail-back' : '#book-detail-pc-close');
            const was = [await rect(head), await rect(leave)];
            await scrollPane(page, 'end');
            expect(await pane(page).evaluate((p) => p.scrollTop)).toBeGreaterThan(100);
            expect([await rect(head), await rect(leave)]).toEqual(was);
            await head.click();
            const done = page.locator('#app-detail .cancel-edit-btn');
            await expect(done).toBeVisible();
            const at = await rect(done);
            await scrollPane(page, 'end');
            expect(await rect(done)).toEqual(at);
            await expect(done).toBeInViewport({ ratio: 1 });
            // 閉じると空になる (次に開いた本へ前の本のボタンを残さない)
            await done.click();
            await expect(head).toBeVisible();
            await leave.click();
            await expect(page.locator('#book-detail-hd-act')).toBeEmpty();
        });

        test('【5通り】短い: 整えた形で全部出る。畳まない', async ({ page }) => {
            const { net, show } = await open(page, SHORT);
            await show();
            await expect(noteBody(page).locator('h1')).toHaveText('北の灯台守');
            await expect(noteBody(page).locator('h1')).toHaveCSS('font-size', '18px');
            await expect(noteBody(page).locator('h2')).toHaveCSS('font-size', '15px');
            await expect(noteBody(page).locator('p').first()).toHaveCSS('font-size', '14px');
            await expect(noteBody(page)).toContainText('灯りは、見る人が居ない夜にも要る。');
            await expect(more(page)).toBeHidden();
            await expect(noteState(page)).toHaveText('');
            expect(net.reads, '開く間に読むのは1回').toBe(1);
        });

        test('【5通り】【基本情報】長い: 行の途中で切らずに畳み、［すべて表示］で全部出る。畳んだ時は「基本情報」が同じ画面に入る', async ({ page }) => {
            const { show } = await open(page, LONG);
            await show();
            await expect(more(page)).toHaveText('すべて表示');
            await expect(more(page)).toHaveAttribute('aria-expanded', 'false');
            const clip = note(page).locator('.bd-note-clip');
            const cut = await rect(clip);
            expect(cut.height).toBeLessThanOrEqual(239);
            await expect(clip).toHaveCSS('border-bottom-width', '1px');
            expect(await clip.evaluate((c) => { // 下の端をまたぐ字の行が無い
                const line = c.getBoundingClientRect().bottom - 1; const w = document.createTreeWalker(c, NodeFilter.SHOW_TEXT); const r = document.createRange(); let n = 0;
                while (w.nextNode()) { if (!w.currentNode.data.trim()) continue; r.selectNodeContents(w.currentNode); n += [...r.getClientRects()].filter((b) => b.top < line - 0.5 && b.bottom > line + 0.5).length; }
                return n;
            })).toBe(0);
            // 読書ノートの頭を上端に置くと、すぐ下の「基本情報」の箱が、下の端まで同じ画面に入る
            await toTop(page, 'long-memo');
            const info = await rect(section(page, 'basic-info')); const nb = await rect(note(page)); const view = await rect(pane(page));
            expect(nb.top).toBeGreaterThanOrEqual(view.top - 1);
            expect(info.top).toBeGreaterThan(nb.bottom - 1);
            expect(info.bottom).toBeLessThanOrEqual(view.bottom + 1);
            await more(page).click();
            await expect(more(page)).toHaveText('一部だけ表示');
            await expect(more(page)).toHaveAttribute('aria-expanded', 'true');
            expect((await rect(clip)).height).toBeGreaterThan(cut.height + 100);
            await more(page).click();
            await expect(more(page)).toHaveText('すべて表示');
            near((await rect(clip)).height, cut.height, '畳み直した高さ');
        });

        test('【5通り】長い: 畳んだ下のリンクへキーで入ると、全部出てから止まる', async ({ page, browserName }) => {
            test.skip(browserName === 'webkit', 'Safari の Tab は、既定ではリンクに止まらない');
            const { show } = await open(page, LONG);
            await show();
            await expect(more(page)).toHaveAttribute('aria-expanded', 'false');
            await editBtn(page).focus();
            await page.keyboard.press('Tab');
            const link = noteBody(page).getByRole('link', { name: '参考のページ' });
            await expect(link).toBeFocused();
            await expect(more(page)).toHaveAttribute('aria-expanded', 'true');
            expect(await note(page).locator('.bd-note-clip').evaluate((c) => c.scrollTop), '枠の中は送られていない').toBe(0);
            await expect(link).toBeInViewport({ ratio: 1 });
            // フォーカスの枠 (リンクの外側 2px) の下の辺も、下のメニューに隠れない
            const ends = await link.evaluate((a) => {
                let box = a.parentElement;
                while (box && !(/auto|scroll/.test(getComputedStyle(box).overflowY) && box.scrollHeight > box.clientHeight)) box = box.parentElement;
                return { ring: a.getBoundingClientRect().bottom + 2, box: box ? box.getBoundingClientRect().bottom : window.innerHeight };
            });
            expect(ends.ring, 'フォーカスの枠の下の端').toBeLessThanOrEqual(ends.box);
        });

        test('【5通り】表だけ: 線の付いた表が出て、はみ出す分は箱の中だけで横に送る', async ({ page }) => {
            const { show } = await open(page, TABLE);
            await show();
            const table = noteBody(page).locator('table');
            await expect(table.locator('td', { hasText: '灯りは消さない' })).toBeAttached();
            await expect(table.locator('td').first()).toHaveCSS('border-top-width', '1px');
            const t = await table.evaluate((e) => ({ inner: e.scrollWidth, own: e.clientWidth }));
            expect(t.inner, '箱より広い表').toBeGreaterThan(t.own);
            const [tb, nb] = [await rect(table), await rect(note(page))];
            expect(tb.right).toBeLessThanOrEqual(nb.right);
            expect(await pane(page).evaluate((p) => p.scrollWidth - p.clientWidth), '詳細は横に送れない').toBe(0);
        });

        test('【5通り】まだ無い: ［読書ノートを書く］だけ。保存先は読まない', async ({ page }) => {
            const { net, show } = await open(page, null);
            await show();
            await expect(writeBtn(page)).toHaveText('読書ノートを書く');
            near((await rect(writeBtn(page))).height, 36, '［読書ノートを書く］の高さ');
            await expect(editBtn(page)).toHaveCount(0);
            await expect(noteState(page)).toHaveText('');
            expect(net.reads).toBe(0);
        });

        test('【5通り】【ほかの箱】読めない: わけと［もう一度読み込む］が出て、ほかの箱は出る。押すと読める', async ({ page }) => {
            const { net, show } = await open(page, SHORT);
            net.failRead = true;
            await show();
            await expect(noteState(page)).toContainText('読書ノートを読み込めませんでした。', { timeout: 20_000 });
            await expect(editBtn(page), '読めない間は編集させない').toHaveCount(0);
            await expect(writeBtn(page), '無いとは言わない').toHaveCount(0);
            for (const s of ['bookshelves', 'short-memo', 'basic-info']) await expect(section(page, s)).toBeVisible();
            await expect(memoBox(page)).toBeEditable();
            net.failRead = false;
            await noteState(page).getByRole('button', { name: 'もう一度読み込む' }).click();
            await expect(noteBody(page)).toContainText('霧の朝の記録。');
            await expect(noteState(page)).toHaveText('');
            await expect(editBtn(page)).toBeVisible();
        });

        test('【直後】書いてすぐ閉じると、送っている間も、送り終わった後も、新しい字が出る', async ({ page }) => {
            const { hub, net, show } = await open(page, SHORT);
            await show();
            await expect(noteBody(page)).toContainText('霧の朝の記録。');
            const release = holdWrites(net);
            await writeNote(page, '書き直した字');
            await expect(noteBody(page)).toHaveText(/^\s*書き直した字/);
            await expect(noteState(page)).toHaveText('保存中');
            expect(noteOf(hub), 'まだ届いていない').not.toContain('書き直した字');
            const reads = net.reads;
            release();
            await expect(noteState(page)).toHaveText('');
            expect(noteOf(hub)).toContain('書き直した字');
            await expect(noteBody(page)).toContainText('書き直した字');
            expect(net.reads, '自分で書いた字は読み直さない').toBe(reads);
        });

        test('【ほかの箱】つながらない: 手元の字と［もう一度保存］が出て、ほかの箱も出る。押すと届く', async ({ page }) => {
            const { hub, net, show } = await open(page, null);
            await show();
            net.failWrite = true;
            await writeNote(page, 'つながらない間に書いた字');
            await expect(noteState(page)).toContainText(NETWORK, { timeout: 30_000 });
            await expect(noteBody(page)).toContainText('つながらない間に書いた字');
            for (const s of ['bookshelves', 'short-memo', 'basic-info']) await expect(section(page, s)).toBeVisible();
            net.failWrite = false;
            await noteState(page).getByRole('button', { name: 'もう一度保存' }).click();
            await expect.poll(() => noteOf(hub)).toContain('つながらない間に書いた字');
            await expect(noteState(page)).toHaveText('');
            await expect(noteBody(page)).toContainText('つながらない間に書いた字');
        });

        test('【生HTML】読書ノートに書いた HTML は動かず、字のまま出る', async ({ page }) => {
            const { show } = await open(page, '前の字\n\n<img src="x" onerror="window.__ran=1">\n\n<script>window.__ran=2</script>\n\n<button onclick="window.__ran=3">押す</button>');
            await show();
            await expect(noteBody(page)).toContainText('<img src="x" onerror="window.__ran=1">');
            await expect(noteBody(page)).toContainText('<script>window.__ran=2</script>');
            await expect(noteBody(page).locator('img, script, .bd-note-md button')).toHaveCount(0);
            expect(await page.evaluate(() => window.__ran)).toBe(undefined);
        });

        test('【ひとこと】送り終わるまで「保存中」、送り終わると「保存済み」が残る', async ({ page }) => {
            const { hub, net, show } = await open(page, null);
            await show();
            await expect(memoState(page), '開いた時は何も出さない').toHaveText('');
            const top = (await rect(note(page))).top;
            const release = holdWrites(net);
            await memoBox(page).fill('冬の夜に読む。');
            await expect(memoState(page)).toHaveText('保存中');
            await page.waitForTimeout(1500); // まとめ保存の予約 (800ms) が過ぎても、届くまでは変わらない
            await expect(memoState(page)).toHaveText('保存中');
            expect(memoOf(hub)).toBe('');
            release();
            await expect(memoState(page)).toHaveText('保存済み');
            expect(memoOf(hub)).toBe('冬の夜に読む。');
            near((await rect(note(page))).top, top, '字が出ても、下の箱は動かない');
            await page.waitForTimeout(2500); // 前は1.5秒で消えていた
            await expect(memoState(page)).toHaveText('保存済み');
            await memoBox(page).fill('冬の夜に読む。続き');
            await expect(memoState(page)).toHaveText('保存中');
        });

        test('【ひとこと】送れない時は失敗の字と［もう一度保存］。押すと届く', async ({ page }) => {
            const { hub, net, show } = await open(page, null);
            await show();
            net.failWrite = true;
            await memoBox(page).fill('届かなかった字');
            await expect(memoState(page)).toContainText(NETWORK, { timeout: 20_000 });
            await expect(memoBox(page)).toHaveValue('届かなかった字');
            net.failWrite = false;
            await memoState(page).getByRole('button', { name: 'もう一度保存' }).click();
            await expect(memoState(page)).toHaveText('保存済み');
            expect(memoOf(hub)).toBe('届かなかった字');
        });
    });
}
