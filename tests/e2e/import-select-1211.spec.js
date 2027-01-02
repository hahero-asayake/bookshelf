// イシュー#1211 (設計書24 の Q-3・Q-9 順2・ADR-280): 本を選ぶ所・取り込み終えた後・受け取れないデータ。
// 印と一覧が残る事・青いボタンの4通り・終わった後の2つの字・失敗の字が赤い事・暗い配色の字を、画面の操作だけで見る。
// 蔵書の中身を丸ごと比べるのは import-data-1211.spec.js。見本の蔵書と渡し方は helpers/import-select.js
import { test, expect } from './helpers/test-base.js';
import {
    LIB, EXCLUDED, ENDED, PC_USE, PHONE_USE, row, rows, again, excludedRow, bootSelect, reopen, openImport, openLibrarySettings, goHome, addByHand, backToImport, hand, toPicked,
    items, item, box, blue, side, picker, done, toastOf, redToast, marks, snapshot, goDark, contrast, settle,
} from './helpers/import-select.js';

const MIX = [...rows(1, 9), again(3), excludedRow()];
const SHOW = '取り込み済みの本も表示する';
const BACK = '取り込み方の一覧へ戻る';
const NEW_ONLY = '選択した本を取り込む', STATUS_ONLY = '状態だけ更新する';
const pick = (page) => page.locator('#select-all-books');
const arrive = async (page, data, via) => { await openImport(page); await hand(page, data, via); await expect(picker(page)).toBeVisible(); };
const libraryAsins = async (page) => (await snapshot(page)).画面の中.蔵書.books.map((b) => b.asin);
// 明るい配色の字の色 (この回では変えない・直す前に測った値)
const LIGHT = { 案内: { chromium: { 字: '117,117,117', 地: '255,255,255', 比: 4.61 }, webkit: { 字: '169,169,169', 地: '255,255,255', 比: 2.35 } }, 点線: { 字: '61,82,255', 地: '255,255,255', 比: 5.46 } }; // 明るい配色の案内の色は、製品では指定していない (ブラウザの初めの色)
const ALL_ON = Object.fromEntries(rows(1, 9).map((b) => [b.title, true]));

for (const [name, use] of [['パソコン1280', PC_USE], ['スマホ390', PHONE_USE]]) {
    const phone = use === PHONE_USE;
    test.describe(name, () => {
        test.use(use);

        test('① 届いた時は新しい本の全部に印。取り込み済みと除外した本には付かない', async ({ page }) => {
            await bootSelect(page);
            await arrive(page, MIX);
            expect(await marks(page)).toEqual(ALL_ON);
            await expect(picker(page)).toContainText('届いた本は11冊です。');
            await expect(picker(page)).toContainText('まだ取り込んでいない本は9冊です。');
            await expect(page.locator('.selected-count')).toHaveText('選択: 9冊');
            await expect(pick(page)).toHaveText('すべて解除');
            await expect(blue(page)).toHaveText(NEW_ONLY);
            await expect(blue(page)).toBeEnabled();
            await page.getByLabel(SHOW).check();
            await expect(items(page)).toHaveCount(11);
            expect(await marks(page)).toEqual({ ...ALL_ON, 在る本3: false, [EXCLUDED.title]: false });
            await expect(item(page, '在る本3')).toContainText('取り込み済み');
            await expect(item(page, EXCLUDED.title)).toContainText('除外した本');
            await expect(box(page, '在る本3')).toBeDisabled();
            await expect(box(page, EXCLUDED.title)).toBeDisabled();
        });

        test('数の2行目は、読み放題と利用終了が在る時だけ。行は題・著者・購入日', async ({ page }) => {
            await bootSelect(page);
            await arrive(page, [row(1, { acquiredTime: Date.UTC(2026, 4, 1, 3) }), row(2, { originType: 'Ku' }), row(3, { originType: 'Prime' }), row(4, { statusFromPlatformSearch: 'Revoked' })]);
            await expect(picker(page)).toContainText('利用終了: 1冊・Kindle Unlimited・Prime Reading: 2冊');
            await expect(item(page, '届いた本1')).toContainText('著者1');
            await expect(item(page, '届いた本1')).toContainText('購入日 2026/5/1');
            await hand2(page, rows(1, 2));
            await expect(picker(page)).not.toContainText('利用終了');
        });
        // 選ぶ所から取り込み方の一覧へ戻って、別のデータを渡す
        async function hand2(page, data) {
            await page.getByRole('button', { name: BACK, exact: true }).click();
            await expect(picker(page)).toBeHidden();
            await hand(page, data);
            await expect(picker(page)).toBeVisible();
        }

        test('② 表示を切り替えても、ホームへ行って戻っても、印と一覧が同じ', async ({ page }) => {
            await bootSelect(page);
            await toPicked(page, MIX);
            await box(page, '届いた本2').uncheck();
            await box(page, '届いた本5').uncheck();
            const want = { ...ALL_ON, 届いた本2: false, 届いた本5: false };
            await page.getByLabel(SHOW).check();
            expect(await marks(page), '切り替えた後').toMatchObject(want);
            await page.getByLabel(SHOW).uncheck();
            expect(await marks(page), '切り替えを戻した後').toEqual(want);
            await goHome(page);
            await openImport(page);
            await expect(picker(page)).toBeVisible();
            expect(await marks(page), 'ホームへ行って戻った後').toEqual(want);
            await expect(page.locator('.selected-count')).toHaveText('選択: 7冊');
            await page.goBack();
            await expect(page.locator('#import-modal')).toBeHidden();
            await page.goForward();
            await expect(picker(page), '「進む」で戻った時').toBeVisible();
            expect(await marks(page)).toEqual(want);
            await settle(page);
            await openLibrarySettings(page);
            await page.locator('#import-kindle').click();
            await expect(picker(page)).toBeVisible();
            expect(await marks(page), '設定の入口から戻った後').toEqual(want);
            // 1冊ずつ・まとめて
            await pick(page).click();
            expect(await marks(page)).toEqual(ALL_ON);
            await expect(pick(page)).toHaveText('すべて解除');
            await pick(page).click();
            await expect(page.locator('.selected-count')).toHaveText('選択: 0冊');
            await expect(pick(page)).toHaveText('すべて選択');
        });

        test('③ 離れている間に同じ番号の本を足す・除外を戻すと、取り込み済みの側へ移り、2冊にならない', async ({ page }) => {
            await bootSelect(page);
            await toPicked(page, [row(1), row(2), row(3), excludedRow()]);
            await goHome(page);
            await openImport(page, 'manual');
            await addByHand(page, row(1).asin, '離れて足した本');
            await openImport(page);
            await expect(picker(page)).toBeVisible();
            expect(await marks(page)).toEqual({ 届いた本2: true, 届いた本3: true });
            await expect(page.locator('.selected-count')).toHaveText('選択: 2冊');
            // 取り込みのページの上に設定を開いて足す・除外を戻す
            await openLibrarySettings(page);
            await page.locator('#add-book-manually').click();
            await addByHand(page, row(2).asin, '設定から足した本');
            await page.locator('#show-exclusions').click();
            await page.locator(`.unexclude-btn[data-asin="${EXCLUDED.asin}"]`).click();
            await expect(toastOf(page, `「${EXCLUDED.title}」を元に戻しました。`)).toBeVisible();
            await page.locator('#exclusions-modal-close').click();
            await settle(page);
            await backToImport(page);
            await expect(picker(page)).toBeVisible();
            expect(await marks(page)).toEqual({ 届いた本3: true });
            await page.getByLabel(SHOW).check();
            await expect(item(page, EXCLUDED.title)).toContainText('取り込み済み');
            await blue(page).click();
            await expect(done(page)).toContainText('1冊を取り込みました。');
            await reopen(page);
            const asins = await libraryAsins(page);
            expect(asins.length, '同じ番号が2つ無い').toBe(new Set(asins).size);
            expect(asins).toEqual(expect.arrayContaining([row(1).asin, row(2).asin, row(3).asin, EXCLUDED.asin]));
        });

        test('④ 青いボタンの4通り (新しい本が無い時と、印を全部外した時)', async ({ page }) => {
            await bootSelect(page);
            const look = async () => {
                const text = await side(page).innerText();
                return { 字: (await blue(page).textContent()).trim(), 押せる: await blue(page).isEnabled(), 横: ['本を選ぶと、取り込めます。', '新しい本はありません。'].filter((t) => text.includes(t)) };
            };
            await arrive(page, [row(1), again(1, ENDED)]);
            expect(await look(), '印あり・状態が変わる本あり').toEqual({ 字: NEW_ONLY, 押せる: true, 横: [] });
            await box(page, '届いた本1').uncheck();
            expect(await look(), '印を全部外す・状態が変わる本あり').toEqual({ 字: STATUS_ONLY, 押せる: true, 横: [] });
            await leave(page);
            await hand(page, [row(1), again(3)]);
            expect(await look(), '印あり・状態は同じ').toEqual({ 字: NEW_ONLY, 押せる: true, 横: [] });
            await box(page, '届いた本1').uncheck();
            expect(await look(), '印を全部外す・状態は同じ').toEqual({ 字: NEW_ONLY, 押せる: false, 横: ['本を選ぶと、取り込めます。'] });
            await leave(page);
            await hand(page, [again(1, ENDED), again(3)]);
            expect(await look(), '新しい本が無い・状態が変わる本あり').toEqual({ 字: STATUS_ONLY, 押せる: true, 横: [] });
            await leave(page);
            await hand(page, [again(1), again(3), excludedRow()]);
            expect(await look(), '新しい本が無い・状態は同じ').toEqual({ 字: NEW_ONLY, 押せる: false, 横: ['新しい本はありません。'] });
        });
        // ［取り込み方の一覧へ戻る］。確かめの箱が出たら［戻る］
        async function leave(page) {
            await page.getByRole('button', { name: BACK, exact: true }).click();
            const ok = page.locator('.cfm-ok');
            await expect(ok.or(page.locator('#import-modal .import-options')).filter({ visible: true })).toHaveCount(1);
            if (await ok.isVisible()) await ok.click();
            await expect(picker(page)).toBeHidden();
        }

        test('［取り込み方の一覧へ戻る］: 印を変えていなければそのまま戻り、変えていたら確かめる', async ({ page }) => {
            await bootSelect(page);
            await arrive(page, rows(1, 3));
            const back = page.getByRole('button', { name: BACK, exact: true });
            await back.click();
            await expect(page.locator('.cfm-overlay')).toHaveCount(0);
            await expect(page.locator('#import-modal .import-options')).toBeVisible();
            await hand(page, rows(1, 3));
            await box(page, '届いた本2').uncheck();
            await back.click();
            const cfm = page.locator('.cfm-overlay');
            await expect(cfm).toContainText('取り込み方の一覧へ戻りますか？');
            await expect(cfm).toContainText('選んだ印と、届いた本の一覧が消えます。');
            await cfm.getByRole('button', { name: 'キャンセル', exact: true }).click();
            expect(await marks(page)).toEqual({ 届いた本1: true, 届いた本2: false, 届いた本3: true });
            await back.click();
            await cfm.getByRole('button', { name: '戻る', exact: true }).click();
            await expect(picker(page)).toBeHidden();
            await expect(page.locator('#import-modal .import-options')).toBeVisible();
            await goHome(page);
            await openImport(page);
            await expect(picker(page), '消した一覧は戻らない').toBeHidden();
        });

        for (const [what, data, want, off] of [
            ['新しい本だけ', rows(1, 2), ['2冊を取り込みました。'], false],
            ['同じままの本が届いた時', [...rows(1, 9), again(3), excludedRow()], ['9冊を取り込みました。', '取り込み済みの本1冊は、そのままです。'], false],
            ['変わった本と同じままの本が混ざる時', [row(1), again(1, ENDED), again(3)], ['1冊を取り込みました。', '取り込み済みの本1冊の、読み放題・利用終了などの状態を更新しました。'], false],
            ['⑤ 状態だけ', [row(1), again(1, ENDED), again(3)], ['取り込み済みの本1冊の、読み放題・利用終了などの状態を更新しました。'], true],
        ]) test(`⑥ 終わった後の字: ${what}`, async ({ page }) => {
            await bootSelect(page);
            await toPicked(page, data);
            if (off) { await box(page, '届いた本1').uncheck(); await expect(blue(page)).toHaveText(STATUS_ONLY); }
            await blue(page).click();
            await expect(done(page)).toBeVisible();
            await expect(picker(page)).toBeHidden();
            const lines = (await done(page).innerText()).split('\n').map((s) => s.trim()).filter(Boolean);
            expect(lines).toEqual([...want, 'すべての本を見る']);
            await expect(done(page)).toBeFocused();
            await done(page).getByRole('button', { name: 'すべての本を見る', exact: true }).click();
            await expect(page).toHaveURL(/#\/bookshelf\/all$/);
            await expect(page.locator('#bookshelf .book-item').first()).toBeVisible();
            if (off) expect(await libraryAsins(page)).not.toContain(row(1).asin);
        });

        test('⑦ 2度押しても、終わった後の冊数の字が変わらない。取り込み中は押せない形になる', async ({ page }) => {
            await bootSelect(page);
            await toPicked(page, rows(1, 2));
            const during = await blue(page).evaluate((b) => { b.click(); const r = { 字: b.textContent.trim(), 印: b.getAttribute('aria-disabled') }; b.click(); return r; });
            await expect(done(page)).toBeVisible();
            await expect(done(page)).toContainText('2冊を取り込みました。');
            await expect(toastOf(page, '取り込みが終わっていません。')).toBeVisible();
            expect(during).toEqual({ 字: '取り込み中', 印: 'true' });
            await page.waitForTimeout(500);
            await expect(done(page)).toContainText('2冊を取り込みました。');
        });

        for (const [cause, text] of [['QuotaExceededError', '端末の空き容量が足りないため、取り込めませんでした。'], ['UnknownError', '取り込めませんでした。蔵書と選んだ印は、押す前のままです。']]) test(`⑧⑬ 途中で失敗すると赤い知らせが出て、一覧と印が残る (${cause})`, async ({ page }) => {
            await bootSelect(page);
            await toPicked(page, [...rows(1, 3), again(1, ENDED)]);
            await box(page, '届いた本2').uncheck();
            await page.evaluate(([k, n]) => { window.failKeys[k] = n; }, [LIB, cause]);
            await blue(page).click();
            await expect(redToast(page, text)).toBeVisible();
            await expect(done(page)).toBeHidden();
            expect(await marks(page)).toEqual({ 届いた本1: true, 届いた本2: false, 届いた本3: true });
            await expect(blue(page)).toHaveText(NEW_ONLY);
            await expect(blue(page)).toBeEnabled();
        });

        test('知らせは、下の段の2つのボタンに重ならない。選ぶ所を離れると元の所に出る', async ({ page }) => {
            await bootSelect(page);
            const long = rows(1, 9), none = row(20, { asin: '' });
            const clear = async (what) => {
                await page.waitForTimeout(400); // 知らせの出る動きと、位置の測り直しが終わるまで
                expect(await page.locator('.toast').count(), `${what}: 知らせが出ている`).toBeGreaterThan(0);
                expect(await page.evaluate(() => {
                    const rect = (e) => e.getBoundingClientRect(), b = [...document.querySelectorAll('#book-selection .import-actions .btn')].map(rect);
                    return [...document.querySelectorAll('.toast')].map(rect).flatMap((t) => [...b.filter((r) => t.left < r.right && r.left < t.right && t.top < r.bottom && r.top < t.bottom), ...(t.top < 0 ? [t] : [])]).length;
                }), `${what}: 重なる所`).toBe(0);
            };
            const away = () => page.evaluate(() => document.body.classList.contains('import-picking'));

            await arrive(page, [...long, none]);
            await clear('番号の無い本・9冊');
            await page.locator('#import-page-body').evaluate((e) => { e.scrollTop = e.scrollHeight; });
            await clear('番号の無い本・終わりまで送った');
            await page.evaluate((k) => { window.failKeys[k] = 'UnknownError'; }, LIB);
            await blue(page).click();
            await expect(redToast(page, '取り込めませんでした。')).toBeVisible();
            await clear('失敗');
            expect(await away()).toBe(true);
            await openLibrarySettings(page);
            expect(await away(), '設定の上では元の所').toBe(false);
            await backToImport(page);
            expect(await away(), '戻った後').toBe(true);
            await leave(page);
            await page.waitForTimeout(100);
            expect(await away(), '取り込み方の一覧では元の所').toBe(false);

            for (const n of [1, 3, 5]) { await hand(page, [...rows(1, n), none]); await clear(`番号の無い本・${n}冊`); await leave(page); }

            await hand(page, long);
            await page.evaluate((k) => { delete window.failKeys[k]; const t = window.setTimeout; window.requestAnimationFrame = () => 0; window.setTimeout = (f, ms, ...a) => t(f, ms === 200 ? 2500 : ms, ...a); }, LIB);
            await blue(page).click();
            await blue(page).click({ force: true });
            await expect(toastOf(page, '取り込みが終わっていません。')).toBeVisible();
            await clear('取り込み中にもう1度押す');
            await expect(done(page)).toBeVisible();
            await page.waitForTimeout(100);
            expect(await away(), '終わった後は元の所').toBe(false);
        });

        test('取り込み中にほかの画面へ移って戻ると、終わった後の字が出る。もう1度離れて戻ると、取り込み方の一覧に戻る', async ({ page }) => {
            await bootSelect(page);
            await toPicked(page, rows(1, 2));
            await page.evaluate(() => { const t = window.setTimeout; window.requestAnimationFrame = () => 0; window.setTimeout = (f, ms, ...a) => t(f, ms === 200 ? 8000 : ms, ...a); });
            await blue(page).click();
            await goHome(page);
            await openImport(page);
            await expect(blue(page), '戻った時は、まだ取り込み中').toHaveText('取り込み中');
            await expect(done(page)).toContainText('2冊を取り込みました。', { timeout: 15_000 });
            await expect(page.locator('#import-method-data')).toBeHidden();
            await goHome(page);
            await openImport(page);
            await expect(done(page)).toBeHidden();
            await expect(page.locator('#import-method-data')).toBeVisible();
            expect((await libraryAsins(page)).filter((a) => a === row(1).asin)).toHaveLength(1);
        });

        test('⑨ 番号の無い本は並ばず、知らせが出る。全部に番号が無い時は進まない', async ({ page }) => {
            await bootSelect(page);
            await arrive(page, [row(1), row(7, { asin: undefined }), row(8, { asin: ' ' })]);
            await expect(toastOf(page, '番号の無い本2冊は、取り込めません。')).toBeVisible();
            expect(await marks(page)).toEqual({ 届いた本1: true });
            await expect(picker(page)).toContainText('届いた本は1冊です。');
            await leave(page);
            await hand(page, [row(7, { asin: '' }), row(8, { asin: undefined })], 'file');
            await expect(redToast(page, '番号の無い本2冊は、取り込めません。')).toBeVisible();
            await expect(picker(page)).toBeHidden();
        });

        test('番号が同じ行: 題も同じなら1行で知らせなし。題が違えば2行で、片方だけも選べ、両方なら知らせが出る', async ({ page }) => {
            await bootSelect(page);
            await arrive(page, [row(1), row(1, { title: ' 届いた本１　' }), row(2), row(2)]);
            await expect(items(page)).toHaveCount(2);
            await expect(picker(page)).toContainText('届いた本は2冊です。');
            await leave(page);
            await hand(page, [row(5, { title: '上巻' }), row(5, { title: '下巻' })]);
            expect(await marks(page)).toEqual({ 上巻: true, 下巻: true });
            await box(page, '下巻').uncheck();
            expect(await marks(page), '片方だけ').toEqual({ 上巻: true, 下巻: false });
            await goHome(page);
            await openImport(page);
            expect(await marks(page), '行って戻った後').toEqual({ 上巻: true, 下巻: false });
            await box(page, '下巻').check();
            await blue(page).click();
            await expect(page.locator('.toast-warn').filter({ hasText: '番号が同じ別の本が1組在ります。本の詳細で番号を付け直せます。' })).toBeVisible();
            await expect(done(page)).toContainText('2冊を取り込みました。');
            await expect(toastOf(page, '取り込めません')).toHaveCount(0);
        });

        for (const via of ['paste', 'file']) test(`⑩⑬ 形違いと空は、選ぶ所へ進まず赤で知らせる (${via === 'paste' ? '貼り付け' : 'ファイル'})。items・books の形は通る`, async ({ page }) => {
            await bootSelect(page);
            await openImport(page);
            const toast = page.locator('.toast').last();
            for (const [data, text] of [['{"a":1}', '取り込みデータではありません。'], ['"字"', '取り込みデータではありません。'], ['null', '取り込みデータではありません。'], ['[1,"x",null]', '取り込みデータではありません。'], ['こわれた字', '取り込みデータではありません。'], ['[]', '取り込みデータに本がありません。'], ['{"items":[]}', '取り込みデータに本がありません。'], ['{"books":[]}', '取り込みデータに本がありません。']]) {
                await hand(page, data, via);
                await expect(toast, data).toContainText(text);
                await expect(toast, data).toHaveClass(/toast-error/);
                await expect(toast, `${data} に英語の字が出ない`).not.toContainText(/[A-Za-z]{4}/);
                await expect(picker(page), data).toBeHidden();
                await toast.locator('.toast-close').click();
                await expect(page.locator('.toast')).toHaveCount(0);
            }
            for (const key of ['items', 'books']) {
                await hand(page, { [key]: rows(1, 2) }, via);
                await expect(items(page)).toHaveCount(2);
                await leave(page);
            }
        });

        test('⑬ ファイルを開けない時は、赤で、英語の字を出さない', async ({ page }) => {
            await bootSelect(page);
            await openImport(page);
            await page.evaluate(() => { File.prototype.text = () => Promise.reject(new DOMException('The requested file could not be read', 'NotReadableError')); });
            await hand(page, rows(1, 2), 'file');
            await expect(redToast(page, 'ファイルを読み込めませんでした。')).toBeVisible();
            await expect(picker(page)).toBeHidden();
        });

        test('⑪ 200冊でも、送っている間ずっと下のボタンが画面の中に残り、一覧は枠の中だけで動かない', async ({ page }) => {
            await bootSelect(page);
            await toPicked(page, rows(1, 200));
            await expect(items(page)).toHaveCount(200);
            const look = () => page.evaluate(() => { const l = document.getElementById('book-list'), b = document.getElementById('import-selected-books').getBoundingClientRect(); return { 中だけで動く: l.scrollHeight > l.clientHeight + 1, 見える: b.top >= 0 && b.bottom <= innerHeight && document.elementFromPoint(b.left + b.width / 2, b.top + b.height / 2)?.closest('#import-selected-books') !== null }; });
            for (const n of [1, 100, 200]) {
                await items(page).nth(n - 1).evaluate((e) => e.scrollIntoView({ block: 'center', behavior: 'instant' }));
                await expect.poll(look, { message: `${n}冊目の所` }).toEqual({ 中だけで動く: false, 見える: true });
            }
        });

        test('D11 一覧の途中まで送って、ホームへ行って戻っても、同じ所に居る', async ({ page }) => {
            await bootSelect(page);
            await toPicked(page, rows(1, 200));
            const at = () => items(page).evaluateAll((els) => els.findIndex((e) => { const r = e.getBoundingClientRect(); return r.bottom > innerHeight / 2; }));
            await items(page).nth(119).evaluate((e) => e.scrollIntoView({ block: 'center', behavior: 'instant' }));
            await settle(page);
            const before = await at();
            expect(before).toBeGreaterThan(100);
            await goHome(page);
            await openImport(page);
            await expect.poll(async () => Math.abs((await at()) - before)).toBeLessThanOrEqual(1);
        });

        test('⑫⑮ 暗い配色で「選択」・貼る欄の案内・点線のボタンが 4.5 以上。明るい配色の色は前と同じ', async ({ page, browserName }) => {
            await bootSelect(page);
            await openImport(page);
            const see = async () => ({ 案内: await contrast(page.locator('#kindle-paste-input'), '::placeholder'), ...(phone ? {} : { 点線: await contrast(page.locator('#kindle-bookmarklet-link')) }) });
            const fold = page.locator('#import-method-data');
            if (!(await fold.evaluate((d) => d.open))) await fold.locator(':scope > summary').click();
            expect(await see(), '明るい配色').toEqual({ 案内: LIGHT.案内[browserName], ...(phone ? {} : { 点線: LIGHT.点線 }) });
            await goDark(page);
            for (const [k, v] of Object.entries(await see())) expect(v.比, `${k} ${JSON.stringify(v)}`).toBeGreaterThanOrEqual(4.5);
            await hand(page, MIX);
            const c = await contrast(page.locator('.selected-count'));
            expect(c.字, JSON.stringify(c)).toBe('230,232,236');
            for (const sel of ['#select-all-books', '#import-selected-books', '#book-list .book-selection-title', '#book-list .book-selection-author', '#book-list .book-selection-meta']) { const v = await contrast(page.locator(sel).first()); expect(v.比, `${sel} ${JSON.stringify(v)}`).toBeGreaterThanOrEqual(4.5); }
        });

        test('通し: 渡す → 選ぶ → ほかの画面へ行って戻る → 取り込む → すべての本で見る → 読み直す', async ({ page }) => {
            await bootSelect(page);
            await arrive(page, MIX, phone ? 'file' : 'paste');
            await box(page, '届いた本4').uncheck();
            await goHome(page);
            await openImport(page);
            await expect(page.locator('.selected-count')).toHaveText('選択: 8冊');
            await blue(page).click();
            await expect(done(page)).toContainText('8冊を取り込みました。');
            await page.getByRole('button', { name: 'すべての本を見る', exact: true }).click();
            await expect(page).toHaveURL(/#\/bookshelf\/all$/);
            const titles = () => page.locator('#bookshelf .book-item .book-title').allTextContents().then((t) => t.map((x) => x.trim())); // innerText は、まだ描いていない画面の外の本 (content-visibility:auto) で空になる
            await expect.poll(async () => (await titles()).length).toBe(13);
            const seen = await titles();
            expect(seen.slice(0, 8)).toEqual([9, 8, 7, 6, 5, 3, 2, 1].map((n) => `届いた本${n}`));
            await reopen(page);
            await expect.poll(titles).toEqual(seen);
            expect((await libraryAsins(page)).length).toBe(13);
        });

        if (phone) for (const via of ['paste', 'file']) test(`⑭ スマホでハイライトのデータを渡すと、1文で知らせる (${via === 'paste' ? '貼り付け' : 'ファイル'})`, async ({ page }) => {
            await bootSelect(page);
            await openImport(page);
            await hand(page, { type: 'kindleHighlightsExport', items: [{ asin: 'B0OLD00001', title: '見本', author: '見本', items: [{ text: '作り物の一文。', location: '10' }] }] }, via);
            await expect(page.locator('.toast-warn').filter({ hasText: 'ハイライトの取り込みは、パソコンで行います。' })).toBeVisible();
            await expect(page.locator('#hl-import-confirm')).toBeHidden();
            await expect(page.locator('.toast')).toHaveCount(1);
        });

        if (!phone) test('⑬ ポップアップが止められた時の知らせが赤い (本・ハイライト)', async ({ page }) => {
            await bootSelect(page, { hub: true });
            await openImport(page);
            await page.evaluate(() => { window.open = () => null; });
            await page.locator('#open-amazon-for-import').click();
            await expect(redToast(page, 'ポップアップが止められました。')).toHaveCount(1);
            await page.locator('.toast-close').first().click();
            await expect(page.locator('.toast')).toHaveCount(0);
            await page.locator('#import-hl-lane > summary').click();
            await page.locator('#open-notebook-for-highlights').click();
            await expect(redToast(page, 'ポップアップが止められました。')).toHaveCount(1);
        });

        if (!phone) test('⑬ Amazon の側で失敗した時の知らせが赤い', async ({ page, context }) => {
            await context.route(/^https:\/\/www\.amazon\.co\.jp\//, (r) => r.fulfill({ status: 200, contentType: 'text/html', body: '<title>模擬の Amazon</title>' }));
            await bootSelect(page);
            await openImport(page);
            const popupP = page.waitForEvent('popup');
            await page.locator('#open-amazon-for-import').click();
            const popup = await popupP;
            await popup.waitForLoadState('domcontentloaded');
            await popup.evaluate(() => window.opener.postMessage({ type: 'kindleBookshelfExport', ok: false, error: '見本の理由' }, '*'));
            await expect(redToast(page, 'Kindle の本を取り込めませんでした')).toBeVisible();
        });
    });
}
