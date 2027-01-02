// 手で足す本の「読了日」の3択 (日付・不明・なし・イシュー#929)。本の詳細の読了日の行 (read-date-detail.spec.js) と
// 同じ値と字 (NoteFields.READ_CHOICES)。書く口は NoteFields.applyReadDate (保存は追加の saveUserData の1回)。
//  - 日付＝READ・acquiredTime その日・readDate／不明＝readMark 'unknown' (readStatus は UNKNOWN)／なし＝何も書かない
//    (印 'none' を書かない＝後で★を付ければ読了)。初めの選びは「なし」・足した後と開き直した後も「なし」へ戻る。
// 画面の導線 (設定 → 蔵書 → 本を手動で追加) から操作する。保存先はハブの模擬 (読み込み直しまで見る)。日付は端末の暦 (timezoneId を固定)。
import { test, expect } from './helpers/test-base.js';
import { openSettingsByClick, escapeOutOfSettings } from './helpers/settings.js';
import { bootWithPluginStore, loadedPluginIds, samplePlugin, PLUGIN_STORE_BOOKS } from './helpers/plugin-store.js';
import { waitForAppLoaded } from './helpers/app-misc.js';

test.use({ locale: 'ja-JP', timezoneId: 'Asia/Tokyo' });

const notesOf = (store) => JSON.parse(store.get('private/notes.json') || '{"notes":{}}').notes;
const modal = (page) => page.locator('#add-book-modal');
const kind = (page, v) => modal(page).locator(`input[name="manual-read-kind"][value="${v}"]`);
const checkedKind = (page) => page.evaluate(() => document.querySelector('#add-book-modal input[name="manual-read-kind"]:checked')?.value || null);
const GOAL = '年間読書目標';
const goalCard = (page) => page.locator('.dashboard-widget', { has: page.locator(`.widget-title:text-is("${GOAL}")`) });

async function boot(page, { width = 1280 } = {}) {
    await page.setViewportSize({ width, height: 900 });
    const mock = await bootWithPluginStore(page, {
        books: PLUGIN_STORE_BOOKS,
        plugins: { 'widget-pack': samplePlugin('widget-pack') },
        files: { 'private/main.json': JSON.stringify({ home: { widgets: [{ id: 'year-goal', span: 6 }] } }) },
    });
    await expect.poll(() => page.evaluate(() => (window.bookshelf?.books || []).length), { timeout: 30_000 }).toBe(PLUGIN_STORE_BOOKS.length);
    return mock;
}

/** 設定 → 蔵書 → 本を手動で追加 を開く */
async function openAdd(page) {
    await openSettingsByClick(page, 'library-section');
    await expect(page.locator('#settings-modal')).toHaveClass(/show/);
    await page.locator('#add-book-manually').click();
    await expect(modal(page)).toHaveClass(/show/);
}
async function closeAdd(page) {
    await page.locator('#add-book-modal-close').click();
    await expect(modal(page)).not.toHaveClass(/show/);
    await escapeOutOfSettings(page);
    await expect(page.locator('#settings-modal')).not.toHaveClass(/show/);
}
/** 欄を埋めて「追加する」。how: {date} | {kind} | {date, kind} (日付を入れた後で radio を替える) */
async function fillAndAdd(page, asin, title, how = {}) {
    await page.locator('#manual-asin').fill(asin);
    await page.locator('#manual-title').fill(title);
    if (how.date !== undefined) await page.locator('#manual-acquired-date').fill(how.date);
    if (how.kind) await kind(page, how.kind).check();
    await page.locator('#add-manually').click();
}
const added = (page, asin) => page.evaluate((a) => (window.bookshelf.books || []).find((b) => b.asin === a) || null, asin);
const readState = (page, asin) => page.evaluate((a) => window.bookshelfAPI.forPlugin('manual-e2e').getReadState(a), asin);
async function openDetail(page, asin) {
    await page.evaluate((a) => { const b = window.bookshelf; b.showBookDetail(b.books.find((x) => x.asin === a)); }, asin);
    await expect(page.locator('#book-detail-pane .bd-title')).toBeVisible();
}
const undatedInNote = async (page) => {
    const n = goalCard(page).locator('.wp-note');
    if (await n.count() === 0) return 0;
    const m = /読了日か★の日が無い ([\d,]+)冊/.exec(await n.textContent());
    return m ? Number(m[1].replace(/,/g, '')) : 0;
};

test('① 「不明」で足す → readMark unknown・UNKNOWN のまま・本の詳細は「不明（手で選んだ）」・読み込み直しても残る・年間読書目標の注記の冊数に入る', async ({ page }) => {
    const mock = await boot(page);
    await expect.poll(() => loadedPluginIds(page), { timeout: 30_000 }).toContain('widget-pack');
    await page.evaluate(() => { location.hash = '#'; });
    await expect(goalCard(page)).toBeVisible();
    const beforeUndated = await undatedInNote(page);
    const beforeYear = await goalCard(page).locator('.wp-num').textContent();

    await openAdd(page);
    expect(await checkedKind(page)).toBe('none'); // 初めは「なし」
    await fillAndAdd(page, 'B0MA929001', '不明で足す本', { kind: 'unknown' });
    await expect(page.locator('.toast', { hasText: '「不明で足す本」を追加しました。' })).toBeVisible();
    expect(await checkedKind(page)).toBe('none'); // 足した後は「なし」へ戻る
    await closeAdd(page);

    expect((await added(page, 'B0MA929001')).readStatus).toBe('UNKNOWN');
    await expect.poll(() => (notesOf(mock.store).B0MA929001 || {}).readMark, { timeout: 15000 }).toBe('unknown');
    expect(notesOf(mock.store).B0MA929001.readDate).toBeUndefined();
    expect(await readState(page, 'B0MA929001')).toMatchObject({ read: true, readAt: null });
    await page.evaluate(() => { location.hash = '#'; });
    await expect.poll(() => undatedInNote(page)).toBe(beforeUndated + 1);
    await expect(goalCard(page).locator('.wp-num')).toHaveText(beforeYear);

    await openDetail(page, 'B0MA929001');
    await expect(page.locator('#book-detail-pane .bd-readdate-v')).toHaveText('不明');
    await expect(page.locator('#book-detail-pane .bd-readdate-src')).toHaveText('（手で選んだ）');

    await page.reload();
    await waitForAppLoaded(page, { books: PLUGIN_STORE_BOOKS.length + 1 });
    await openDetail(page, 'B0MA929001');
    await expect(page.locator('#book-detail-pane .bd-readdate-v')).toHaveText('不明');
    await expect(page.locator('#book-detail-pane .bd-readdate-src')).toHaveText('（手で選んだ）');
});

test('② 何も選ばずに足す → readDate も readMark も書かない・読了でない → 後で★を付けると読了 ／ ⑥ 開き直しても「なし」', async ({ page }) => {
    const mock = await boot(page);
    await openAdd(page);
    // 日付の欄に触れて値を入れても、閉じて開き直すと「なし」・空へ戻る
    await page.locator('#manual-acquired-date').fill('2026-01-02');
    expect(await checkedKind(page)).toBe('date'); // 日付の欄に触れたら「日付」
    await page.locator('#add-book-modal-close').click();
    await page.locator('.cfm-ok').click(); // 入力した内容を破棄する (イシュー#1181)
    await escapeOutOfSettings(page);
    await openAdd(page);
    expect(await checkedKind(page)).toBe('none');
    await expect(page.locator('#manual-acquired-date')).toHaveValue('');

    await fillAndAdd(page, 'B0MA929002', '何も選ばずに足す本');
    await expect(page.locator('.toast', { hasText: '「何も選ばずに足す本」を追加しました。' })).toBeVisible();
    await closeAdd(page);
    expect((await added(page, 'B0MA929002')).readStatus).toBe('UNKNOWN');
    expect(await readState(page, 'B0MA929002')).toMatchObject({ read: false });
    await expect.poll(() => [...mock.store.values()].some((v) => String(v).includes('B0MA929002')), { timeout: 15000 }).toBe(true);
    const n = notesOf(mock.store).B0MA929002 || {};
    expect(n.readDate).toBeUndefined();
    expect(n.readMark).toBeUndefined();

    await openDetail(page, 'B0MA929002');
    await expect(page.locator('#book-detail-pane .bd-readdate-v')).toHaveText('なし');
    await page.locator('#book-detail-pane .star-rating .star[data-rating="4"]').first().click();
    await expect.poll(() => (notesOf(mock.store).B0MA929002 || {}).rating || 0, { timeout: 15000 }).toBe(4);
    expect((await readState(page, 'B0MA929002')).read).toBe(true);
    await expect(page.locator('#book-detail-pane .bd-readdate-src')).toHaveText('（★を付けた日）');
});

test('③ 日付で足す → 今と同じ (READ・readDate・acquiredTime その日) ／ ④ 「日付」で空のまま → 知らせて足さない ／ ⑤ 日付の後で「不明」に替える → readMark だけ', async ({ page }) => {
    const mock = await boot(page);
    await openAdd(page);
    // ④ 「日付」を選んで欄は空のまま
    await fillAndAdd(page, 'B0MA929004', '日付が空の本', { kind: 'date' });
    await expect(page.getByText('読了日が空です。')).toBeVisible();
    expect(await added(page, 'B0MA929004')).toBeNull();

    // ③ 日付を入れて足す
    await fillAndAdd(page, 'B0MA929003', '日付で足す本', { date: '2026-03-04' });
    await expect(page.locator('.toast', { hasText: '「日付で足す本」を追加しました。' })).toBeVisible();
    const b3 = await added(page, 'B0MA929003');
    expect(b3.readStatus).toBe('READ');
    expect(b3.acquiredTime).toBe(await page.evaluate(() => new Date(2026, 2, 4).getTime()));
    await expect.poll(() => (notesOf(mock.store).B0MA929003 || {}).readDate, { timeout: 15000 }).toBe('2026-03-04');
    expect(notesOf(mock.store).B0MA929003.readMark).toBeUndefined();

    // ⑤ 日付を入れた後で「不明」へ替える → 日付の欄の値は使わない
    await fillAndAdd(page, 'B0MA929005', '日付の後で不明にした本', { date: '2026-05-06', kind: 'unknown' });
    await expect(page.locator('.toast', { hasText: '「日付の後で不明にした本」を追加しました。' })).toBeVisible();
    const b5 = await added(page, 'B0MA929005');
    expect(b5.readStatus).toBe('UNKNOWN');
    expect(b5.acquiredTime).not.toBe(await page.evaluate(() => new Date(2026, 4, 6).getTime()));
    await expect.poll(() => (notesOf(mock.store).B0MA929005 || {}).readMark, { timeout: 15000 }).toBe('unknown');
    expect(notesOf(mock.store).B0MA929005.readDate).toBeUndefined();
    expect(await added(page, 'B0MA929004')).toBeNull();
});

for (const width of [1280, 390]) {
    test(`並び (幅${width}): 3つの radio の左端がそろい、日付の欄は「日付」と同じ行・欄は枠からはみ出さない`, async ({ page }) => {
        await boot(page, { width });
        await openAdd(page);
        const m = await page.evaluate(() => {
            const r = (el) => el.getBoundingClientRect();
            const radios = [...document.querySelectorAll('#add-book-modal input[name="manual-read-kind"]')].map(r);
            const date = r(document.getElementById('manual-acquired-date'));
            const set = r(document.querySelector('#add-book-modal .manual-readdate fieldset'));
            return {
                lefts: radios.map((x) => x.left),
                dateMidY: date.top + date.height / 2, dateRadioMidY: radios[0].top + radios[0].height / 2,
                dateLeft: date.left, dateRight: date.right, dateRadioRight: radios[0].right,
                setLeft: set.left, setRight: set.right,
                tops: radios.map((x) => x.top),
            };
        });
        console.log(`[929 align ${width}]`, JSON.stringify(m));
        expect(Math.max(...m.lefts) - Math.min(...m.lefts)).toBeLessThanOrEqual(1);
        expect(Math.abs(m.dateMidY - m.dateRadioMidY)).toBeLessThanOrEqual(4);
        expect(m.dateLeft).toBeGreaterThan(m.dateRadioRight);
        expect(m.dateRight).toBeLessThanOrEqual(m.setRight + 0.5);
        expect(m.tops[0]).toBeLessThan(m.tops[1]);
        expect(m.tops[1]).toBeLessThan(m.tops[2]);
        // 名前: fieldset の legend と日付の欄の aria-label
        await expect(modal(page).getByRole('group', { name: '読了日（任意）' })).toBeVisible();
        await expect(modal(page).getByLabel('読了日の日付')).toBeVisible();
    });
}
