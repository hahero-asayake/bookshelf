// イシュー#1157: 読書ノート (長文メモ) を2台で直した時、選ばない限り相手の分もこの端末の分も消えない。
// 止めた時に出る箱 (#memo-conflict-dialog) は蔵書の食い違いと同じ定義 (js/bookshelf.js CONFLICT_DIALOG) で、字もそこから読む。
// 保存先は模擬のハブと模擬の GitHub。相手の端末の保存は、模擬の保存先の中身を直に書き換えて作る
import { test, expect } from './helpers/test-base.js';
import { readFileSync } from 'node:fs';
import { bootAppForTest } from './helpers/gate-setup.js';
import { createHubStateForTest, seedHubDataForTest, seedHubLoginForTest, mockHubForTest, waitForHubStartupForTest } from './helpers/gate-hub.js';
import { createMockGitHubForTest, seedGitHubDataForTest, seedGitHubLoginForTest, mockGitHubForTest, putGitHubFilesForTest, readGitHubFileForTest, removeGitHubPathsForTest } from './helpers/gate-github.js';
import { openBookMemoInAppEditor, waitForBookMemoEditor, setBookMemoValue, getBookMemoValue, hasBookMemoEditor } from './helpers/book-memo.js';

const ASIN = 'B000000001';
const FILE = `${ASIN}__フィクスチャの本_1.md`;
const PATH = `private/books/${FILE}`;
const BASE = '前の行';
const MINE = '前の行\nAの行';
const THEIRS = '前の行\nBの行';
const STOPPED = /他の場所で更新されています/;

// 箱の字は本体の定義から読む (ここに写しを置かない)
const src = readFileSync(new URL('../../js/bookshelf.js', import.meta.url), 'utf-8');
const DEF = new Function(`${src.slice(src.indexOf('const CONFLICT_DIALOG'), src.indexOf('\n});', src.indexOf('const CONFLICT_DIALOG')) + 4)}; return CONFLICT_DIALOG;`)();
const labelOf = (v) => DEF.choices.find((c) => c.value === v).label;

const STORES = {
    async hub(page) {
        const hub = createHubStateForTest();
        seedHubDataForTest(hub);
        await seedHubLoginForTest(page, hub, { method: 'hub', library: false });
        await mockHubForTest(page, hub);
        return {
            read: () => (hub.files.has(PATH) ? hub.files.get(PATH).content : null),
            write: (text) => { hub.seq += 1; hub.files.set(PATH, { content: text, etag: `"v${hub.seq}"` }); },
            remove: () => { hub.files.delete(PATH); },
        };
    },
    async github(page) {
        const gh = createMockGitHubForTest();
        seedGitHubDataForTest(gh);
        await seedGitHubLoginForTest(page, gh);
        await mockGitHubForTest(page, gh);
        return {
            read: () => readGitHubFileForTest(gh, PATH),
            write: (text) => putGitHubFilesForTest(gh, { [PATH]: text }),
            remove: () => { removeGitHubPathsForTest(gh, PATH); },
        };
    },
};

const box = (page) => page.locator('#memo-conflict-dialog');
const pick = (page, v) => box(page).getByRole('button', { name: labelOf(v), exact: true }).click();
const done = (page) => page.locator('#book-memo-fs-done').click();
const status = (page) => page.locator('#book-memo-status');
const bodyOf = (text) => (text == null ? null : text.replace(/^---\n[\s\S]*?\n---\n+/, '').trim());
const toastOf = (page, text) => page.locator('.toast', { hasText: text });

// 読書ノートを開いて書き、その間に別の端末が同じ読書ノートを変えた所まで
async function startConflict(page, kind, other = (store) => store.write(THEIRS)) {
    const store = await STORES[kind](page);
    store.write(BASE);
    await bootAppForTest(page);
    await waitForHubStartupForTest(page);
    await openBookMemoInAppEditor(page, ASIN);
    await waitForBookMemoEditor(page);
    await expect.poll(() => getBookMemoValue(page)).toBe(BASE);
    other(store);
    await setBookMemoValue(page, MINE);
    return store;
}

// この読書ノートへの通信だけを数える・止める・落とす
async function watchMemoTraffic(page) {
    const t = { puts: 0, failReads: false, hold: null, holdPut: null, failPut: false };
    await page.route((url) => decodeURIComponent(url.href).includes(FILE), async (route) => {
        const m = route.request().method();
        if (m === 'PUT') {
            t.puts += 1;
            if (t.holdPut) await t.holdPut;
            if (t.failPut) return route.abort();
        }
        if (m === 'GET') {
            if (t.hold) await t.hold;
            if (t.failReads) return route.abort();
        }
        return route.fallback();
    });
    return t;
}

const expectOpenWith = async (page, text) => {
    expect(await hasBookMemoEditor(page)).toBe(true);
    expect(await getBookMemoValue(page)).toBe(text);
};

for (const kind of Object.keys(STORES)) {
    for (const [width, height] of [[390, 844], [1280, 900]]) {
        test.describe(`読書ノートの2台の食い違い ${kind}・幅${width}`, () => {
            test.use({ viewport: { width, height } });

            test('「完了」をもう一度押しても、相手の行が保存先に残る', async ({ page }) => {
                const store = await startConflict(page, kind);
                await done(page);
                await expect(status(page)).toHaveText(STOPPED);
                if (await box(page).count()) await page.keyboard.press('Escape');
                await done(page);
                // 2回目の結果が出るまで待つ (止まれば題の下の字・通れば閉じる)
                await expect.poll(async () => !(await hasBookMemoEditor(page)) || STOPPED.test(await status(page).textContent())).toBe(true);
                expect(bodyOf(store.read())).toBe(THEIRS);
            });

            test('止まった時に箱が出る。Esc では箱だけ閉じ、もう一度「完了」で同じ箱が出る', async ({ page }) => {
                const store = await startConflict(page, kind);
                await done(page);
                await expect(box(page)).toBeVisible();
                await expect(box(page).locator('.cfm-title')).toHaveText(DEF.title);
                await expect(box(page).locator('.cfm-message')).toHaveText(DEF.message());
                await expect(box(page).getByRole('button')).toHaveText(DEF.choices.map((c) => c.label));
                await expect(box(page).getByRole('button', { name: labelOf(DEF.first) })).toBeFocused();
                // 箱も3つのボタンも画面の中に在る
                const vw = page.viewportSize();
                for (const el of [box(page), ...(await box(page).getByRole('button').all())]) {
                    const r = await el.boundingBox();
                    expect(r.x).toBeGreaterThanOrEqual(0);
                    expect(r.y).toBeGreaterThanOrEqual(0);
                    expect(r.x + r.width).toBeLessThanOrEqual(vw.width);
                    expect(r.y + r.height).toBeLessThanOrEqual(vw.height);
                }
                await page.keyboard.press('Escape');
                await expect(box(page)).toHaveCount(0);
                await expectOpenWith(page, MINE);
                await expect(status(page)).toHaveText(STOPPED);
                expect(bodyOf(store.read())).toBe(THEIRS);
                // 2回目は「完了」でなく Esc で閉じる道から。同じ箱が1つだけ出る
                await page.keyboard.press('Escape');
                await expect(box(page)).toBeVisible();
                await page.keyboard.press('Escape');
                await expect(box(page)).toHaveCount(0);
                await done(page);
                await expect(box(page)).toBeVisible();
                await expect(box(page)).toHaveCount(1);
                expect(bodyOf(store.read())).toBe(THEIRS);
            });

            test('「保存先の内容を読み込む」で、本文が相手の中身になり、開いたまま', async ({ page }) => {
                const store = await startConflict(page, kind);
                await done(page);
                await pick(page, 'remote');
                await expect.poll(() => getBookMemoValue(page)).toBe(THEIRS);
                await expect(box(page)).toHaveCount(0);
                await expect(status(page)).toHaveText(`2行・${THEIRS.length}字`);
                expect(bodyOf(store.read())).toBe(THEIRS);
                // 続けて書いて「完了」を押すと、相手の行の上に足した物が保存される
                await setBookMemoValue(page, `${THEIRS}\n続き`);
                await done(page);
                await expect.poll(() => hasBookMemoEditor(page)).toBe(false);
                expect(bodyOf(store.read())).toBe(`${THEIRS}\n続き`);
            });

            test('「この端末の内容で保存先を上書き」で、この端末の本文が保存されて閉じる', async ({ page }) => {
                const store = await startConflict(page, kind);
                await done(page);
                await pick(page, 'local');
                await expect.poll(() => hasBookMemoEditor(page)).toBe(false);
                await expect(box(page)).toHaveCount(0);
                expect(bodyOf(store.read())).toBe(MINE);
            });

            test('「この端末の内容を書き出す」で .md が落ち、何も変わらず箱が出直す', async ({ page }) => {
                const store = await startConflict(page, kind);
                await done(page);
                const [download] = await Promise.all([page.waitForEvent('download'), pick(page, 'export')]);
                expect(download.suggestedFilename()).toBe(FILE);
                expect(bodyOf(readFileSync(await download.path(), 'utf-8'))).toBe(MINE);
                await expect(toastOf(page, DEF.exported)).toBeVisible();
                await expect(box(page)).toBeVisible();
                await expectOpenWith(page, MINE);
                expect(bodyOf(store.read())).toBe(THEIRS);
            });

            test('戻るで閉じる道でも箱が出て、選んだ後に閉じる', async ({ page }) => {
                const store = await startConflict(page, kind);
                await page.goBack();
                await expect(box(page)).toBeVisible();
                await expectOpenWith(page, MINE);
                // 箱が出ている間の戻るは、選ばずに閉じる (確認の箱と同じ)。読書ノートは開いたまま
                await page.goBack();
                await expect(box(page)).toHaveCount(0);
                await expectOpenWith(page, MINE);
                await expect(status(page)).toHaveText(STOPPED);
                expect(bodyOf(store.read())).toBe(THEIRS);
                await page.goBack();
                await expect(box(page)).toBeVisible();
                await pick(page, 'local');
                await expect.poll(() => hasBookMemoEditor(page)).toBe(false);
                await expect(page.locator('#book-memo-modal')).toBeHidden();
                expect(bodyOf(store.read())).toBe(MINE);
            });
        });
    }
}

// 通信の途中・失敗・相手が消した時 (幅では変わらないので、保存先ごとに1つの幅で見る)
for (const [kind, width, height] of [['hub', 390, 844], ['github', 1280, 900]]) {
    test.describe(`読書ノートの2台の食い違いの端 ${kind}・幅${width}`, () => {
        test.use({ viewport: { width, height } });

        test('選んだ後の通信の間に「完了」を重ねて押しても、箱は増えず1回だけ書く', async ({ page }) => {
            const store = await startConflict(page, kind);
            await done(page);
            await expect(box(page)).toBeVisible();
            // 箱が出ている間: 箱の下の「完了」を直に押す
            await page.locator('#book-memo-fs-done').dispatchEvent('click');
            await expect(box(page)).toHaveCount(1);
            const t = await watchMemoTraffic(page);
            let release;
            t.hold = new Promise((r) => { release = r; });
            await pick(page, 'local');
            await expect(status(page)).toHaveText('保存中');
            await done(page);
            await done(page);
            await expect(box(page)).toHaveCount(0);
            expect(t.puts).toBe(0);
            release();
            await expect.poll(() => hasBookMemoEditor(page)).toBe(false);
            expect(t.puts).toBe(1);
            await expect(box(page)).toHaveCount(0);
            expect(bodyOf(store.read())).toBe(MINE);
        });

        for (const [v, text] of [['remote', /読み込めませんでした（/], ['local', DEF.overwriteFailed]]) {
            test(`「${labelOf(v)}」の読み直しに失敗したら、何も変えずに知らせて選び直せる`, async ({ page }) => {
                const store = await startConflict(page, kind);
                await done(page);
                await expect(box(page)).toBeVisible();
                const t = await watchMemoTraffic(page);
                t.failReads = true;
                await pick(page, v);
                await expect(toastOf(page, text)).toBeVisible({ timeout: 30_000 });
                await expect(box(page)).toBeVisible();
                await expectOpenWith(page, MINE);
                await expect(status(page)).toHaveText(STOPPED);
                expect(t.puts).toBe(0);
                expect(bodyOf(store.read())).toBe(THEIRS);
                t.failReads = false;
                await pick(page, v);
                if (v === 'remote') await expect.poll(() => getBookMemoValue(page)).toBe(THEIRS);
                else await expect.poll(() => store.read() && bodyOf(store.read())).toBe(MINE);
            });
        }

        test('相手が消していた時の「読み込む」は、開いた時と同じくテンプレートから', async ({ page }) => {
            const store = await startConflict(page, kind, (s) => s.remove());
            await done(page);
            await pick(page, 'remote');
            await expect(box(page)).toHaveCount(0);
            await expect.poll(() => getBookMemoValue(page)).not.toContain('Aの行');
            await expect(status(page)).toHaveText(/^\d+行・\d+字$/);
            expect(await hasBookMemoEditor(page)).toBe(true);
            expect(store.read()).toBe(null);
        });

        test('相手が消していた時の「上書き」は、この端末の本文で作り直す', async ({ page }) => {
            const store = await startConflict(page, kind, (s) => s.remove());
            await done(page);
            await pick(page, 'local');
            await expect.poll(() => hasBookMemoEditor(page)).toBe(false);
            expect(bodyOf(store.read())).toBe(MINE);
        });
    });
}

// 保存の通信の間に「変更を破棄」で閉じて別の本の読書ノートを開いた時、前の保存の終わりが後から開いた方に触らない
const ASIN2 = 'B000000002';
const SECOND = '2冊目に書いた字';
for (const [kind, width, height] of [['hub', 390, 844], ['github', 1280, 900]]) {
    test.describe(`読書ノートの保存の途中に別の本を開く ${kind}・幅${width}`, () => {
        test.use({ viewport: { width, height } });

        // 1冊目の保存を通信の途中で止めたまま閉じ、2冊目を開いて書いた所まで。続きは release で流す
        async function openSecondWhileSaving(page, other) {
            const store = await startConflict(page, kind, other);
            const t = await watchMemoTraffic(page);
            let release;
            t.holdPut = new Promise((r) => { release = r; });
            await done(page);
            await expect.poll(() => t.puts).toBe(1);
            await page.locator('#book-memo-fs-cancel').click();
            await page.getByRole('button', { name: '変更を破棄', exact: true }).click();
            await expect.poll(() => hasBookMemoEditor(page)).toBe(false);
            await openBookMemoInAppEditor(page, ASIN2);
            await waitForBookMemoEditor(page);
            await setBookMemoValue(page, SECOND);
            await expect(status(page)).toHaveText(`1行・${SECOND.length}字`);
            return { store, t, release };
        }
        const expectSecondUntouched = async (page) => {
            await expectOpenWith(page, SECOND);
            await expect(page.locator('#book-memo-modal')).toBeVisible();
            await expect(status(page)).toHaveText(`1行・${SECOND.length}字`);
            await expect(box(page)).toHaveCount(0);
            // 書きかけの印も残っている: 「キャンセル」で破棄の確認が出る
            await page.locator('#book-memo-fs-cancel').click();
            await page.getByRole('button', { name: '編集を続ける', exact: true }).click();
            // 2冊目の「完了」はふつうに保存して閉じる
            await done(page);
            await expect.poll(() => hasBookMemoEditor(page)).toBe(false);
        };

        test('前の保存が通っても、後から開いた方は閉じず、書いた字も残る', async ({ page }) => {
            const { store, release } = await openSecondWhileSaving(page, () => {});
            release();
            await expect.poll(() => bodyOf(store.read())).toBe(MINE);
            await expect.poll(() => page.evaluate((a) => !!window.bookshelf.userData.notes[a]?.hasDetailMemo, ASIN)).toBe(true);
            await page.waitForTimeout(1000); // 「何も起きない」を見るための間
            await expectSecondUntouched(page);
        });

        for (const [name, other, failPut] of [['失敗して', () => {}, true], ['別の端末の変更で止まって', (s) => s.write(THEIRS), false]]) {
            test(`前の保存が${name}も、後から開いた方の題の下に字を出さず、箱も出さない`, async ({ page }) => {
                const { t, release } = await openSecondWhileSaving(page, other);
                t.failPut = failPut;
                const failed = page.waitForEvent('console', { predicate: (m) => m.text().includes('長文メモ保存失敗'), timeout: 40_000 });
                release();
                await failed;
                await page.waitForTimeout(500); // 「何も起きない」を見るための間
                await expectSecondUntouched(page);
            });
        }
    });
}
