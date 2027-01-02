// まとめ保存を送っている途中に手元で変えた欄を、別の端末も違う値に変えていた時、手元の値が黙って消えず、今ある選ぶ箱が出る (イシュー#1218)。
// 保存先3つ × (どちらを選んでも、その値が手元と保存先の両方に残る・箱の前に読み直しても手元の値が消えない)。
// ★・読了日・打ってすぐの字・同じ値は、ふだんは保存先を1つずつ。全部の組は LATE_ALL=1。
import { test, expect } from './helpers/test-base.js';
import { waitForHubStartupForTest } from './helpers/gate-hub.js';
import { touchLocalFileForTest } from './helpers/gate-local.js';
import { waitForAppLoaded } from './helpers/app-misc.js';
import { ASIN, OTHER, SPARE, SLOW, EDIT, memoBox, openDetail, star, saved, pending, start, holdWrite, changeElsewhere } from './helpers/late-edit-stores.js';

const ALL = !!process.env.LATE_ALL;
const THEIRS = '別の端末のひとこと';
const MINE = '送った後に手元で打った字';
const SETTINGS = 'private/settings.json';
const box = (page) => page.locator('#sync-conflict-dialog');
const anyBox = (page) => page.locator('.conflict-dialog');
const pick = (page, name) => box(page).getByRole('button', { name }).click();
const REMOTE = '保存先の内容を読み込む';
const LOCAL = 'この端末の内容で保存先を上書き';
const mine = (page, field = 'memo') => page.evaluate(([a, f]) => (window.bookshelf.userData.notes[a] || {})[f], [ASIN, field]);
const theirs = async (store, field = 'memo') => (await saved(store)).notes[ASIN][field];

/** 別の端末が直した後に、保存を1つ送りかけで止め、その間に手元で変えてから放す。soon = 打ってすぐ (手元へ書く前) に放す */
async function late(page, kind, store, run, { soon = false, field, value } = {}) {
    await changeElsewhere(page, kind, store, { same: true, field, value });
    const hold = await holdWrite(page, kind);
    await openDetail(page, SPARE);
    await star(page, 2);
    await expect.poll(() => hold.held(), SLOW).toBe(true);
    await openDetail(page, ASIN);
    await run(page);
    if (!soon) await page.waitForTimeout(1200); // 手元へ書き、次の保存が予約される所まで
    await hold.end();
}
const type = (text) => (page) => EDIT.memo(page, text);
/** 箱が出ている間は、手元は手元の値・保存先は相手の値のまま */
async function expectBox(page, store, field, my, their) {
    await expect(box(page)).toBeVisible({ timeout: 15_000 });
    expect(await mine(page, field)).toBe(my);
    expect(await theirs(store, field)).toBe(their);
}
/** 選んだ後: 手元と保存先の両方が want で、送る物も箱も残らない。少し待っても変わらない */
async function expectBoth(page, store, field, want) {
    await expect.poll(() => mine(page, field).catch(() => null), SLOW).toBe(want);
    await expect.poll(() => theirs(store, field).catch(() => null), SLOW).toBe(want);
    await expect.poll(() => pending(page), SLOW).toBe(null);
    await page.waitForTimeout(1500);
    expect([await mine(page, field), await theirs(store, field)]).toEqual([want, want]);
    await expect(anyBox(page)).toHaveCount(0);
}
async function reload(page) {
    await page.reload();
    await waitForHubStartupForTest(page);
    await waitForAppLoaded(page, { books: 5 });
}

test.use({ viewport: { width: 1280, height: 900 }, timezoneId: 'Asia/Tokyo' });
test.beforeEach(() => test.setTimeout(90_000));

for (const kind of ['hub', 'github', 'local']) {
    test.describe(`送っている途中に変えた欄を別の端末も変えていた ${kind}`, () => {
        test.skip(({ browserName }) => kind === 'local' && browserName !== 'chromium', 'この端末のフォルダは PC の Chrome/Edge だけ');
        const usual = (only) => ALL || kind === only;

        test(`［${REMOTE}］: 相手の字が両方に残る`, async ({ page }) => {
            const store = await start(page, kind, {});
            await late(page, kind, store, type(MINE));
            await expectBox(page, store, 'memo', MINE, THEIRS);
            await expect(box(page).locator('.cfm-place')).toContainText('「フィクスチャの本 2」のひとこと');
            await pick(page, REMOTE);
            await expectBoth(page, store, 'memo', THEIRS);
        });

        test(`［${LOCAL}］: 手元の字が両方に残り、ほかの本の直しも残る`, async ({ page }) => {
            const store = await start(page, kind, {});
            await late(page, kind, store, type(MINE));
            await expectBox(page, store, 'memo', MINE, THEIRS);
            await pick(page, LOCAL);
            await expectBoth(page, store, 'memo', MINE);
            const { notes } = await saved(store);
            expect([notes[OTHER].memo, notes[OTHER].rating, notes[SPARE].rating]).toEqual(['別の端末の字', 1, 2]);
        });

        test('箱が出る前に読み直しても、手元の字が残って箱が出る', async ({ page }) => {
            const store = await start(page, kind, {});
            await late(page, kind, store, type(MINE));
            await page.waitForFunction(() => !!localStorage.getItem('virtualBookshelf_syncConflict'), null, { timeout: 15_000 });
            await reload(page);
            await expectBox(page, store, 'memo', MINE, THEIRS);
            await pick(page, LOCAL);
            await expectBoth(page, store, 'memo', MINE);
        });

        if (usual('hub')) test('打ってすぐ (手元へ書く前) の字でも箱が出る', async ({ page }) => {
            const store = await start(page, kind, {});
            await late(page, kind, store, type(MINE), { soon: true });
            await expectBox(page, store, 'memo', MINE, THEIRS);
            await pick(page, REMOTE);
            await expectBoth(page, store, 'memo', THEIRS);
        });

        if (usual('github')) test('★を別の数にした: 箱が出て、選んだ★が両方に残る', async ({ page }) => {
            const store = await start(page, kind, {});
            await late(page, kind, store, (p) => EDIT.rating(p, 4), { field: 'rating', value: 3 });
            await expectBox(page, store, 'rating', 4, 3);
            await pick(page, LOCAL);
            await expectBoth(page, store, 'rating', 4);
        });

        if (usual('local')) test('読了日を別の日にした: 箱が出て、選んだ日が両方に残る', async ({ page }) => {
            const store = await start(page, kind, { readDate: '2026-05-01' });
            await late(page, kind, store, (p) => EDIT.readDate(p, '2026-04-04'), { field: 'readDate', value: '2026-03-03' });
            await expectBox(page, store, 'readDate', '2026-04-04', '2026-03-03');
            await pick(page, LOCAL);
            await expectBoth(page, store, 'readDate', '2026-04-04');
        });

        if (usual('hub')) test('同じ字に変えていた: 箱は出ない', async ({ page }) => {
            const store = await start(page, kind, {});
            await late(page, kind, store, type(THEIRS));
            await expectBoth(page, store, 'memo', THEIRS);
        });
    });
}

// ===== 本の詳細のひとことの欄 (記事の欄の #1163 と同じ形) =====
test('カーソルが在るだけの欄は相手の字に替わり、続けて打っても相手の字が消えない', async ({ page }) => {
    const store = await start(page, 'hub', {});
    await late(page, 'hub', store, async (p) => { await memoBox(p).focus(); await p.keyboard.press('End'); });
    await expect(memoBox(page)).toHaveValue(THEIRS, SLOW);
    await expect(memoBox(page)).toBeFocused();
    await page.keyboard.type('の続き');
    await expectBoth(page, store, 'memo', `${THEIRS}の続き`);
});

test('日本語の変換の途中は欄の字を替えず箱も出さず、変換が終わったら箱で選ぶ', async ({ page, browserName }) => {
    test.skip(browserName !== 'chromium', '変換の途中を作る口 (Input.imeSetComposition) が chromium だけに在る');
    const store = await start(page, 'hub', {});
    const cdp = await page.context().newCDPSession(page);
    await late(page, 'hub', store, async (p) => {
        await memoBox(p).focus();
        await p.keyboard.press('End');
        await cdp.send('Input.imeSetComposition', { text: 'かん', selectionStart: 2, selectionEnd: 2 });
    });
    await page.waitForFunction(() => !!localStorage.getItem('virtualBookshelf_syncConflict'), null, { timeout: 15_000 });
    await page.waitForTimeout(1500); // 変換中に次の保存が来ても箱は出ない
    await expect(anyBox(page)).toHaveCount(0);
    await expect(memoBox(page)).toHaveValue('元のひとことかん');
    await cdp.send('Input.insertText', { text: '感' });
    await expectBox(page, store, 'memo', '元のひとこと感', THEIRS);
    await pick(page, LOCAL);
    await expectBoth(page, store, 'memo', '元のひとこと感');
});

// ===== 全端末で共通の設定。別の端末はファイルの書き換えで作る =====
test.describe('共通の設定がぶつかった', () => {
    test.skip(({ browserName }) => browserName !== 'chromium', 'この端末のフォルダは PC の Chrome/Edge だけ');
    const set = (page, id, v) => page.locator(id).evaluate((el, text) => { el.value = text; el.dispatchEvent(new Event('change', { bubbles: true })); }, v);
    const file = async (store) => JSON.parse(await store.text(SETTINGS));
    const now = (page) => page.evaluate(() => window.bookshelf.userData.settings.ogpSiteName);
    const elsewhere = async (page, store) => {
        const s = await file(store);
        await touchLocalFileForTest(page, 'write', SETTINGS, JSON.stringify({ ...s, ogpSiteName: '別の端末の名前', _updatedAt: { ...s._updatedAt, ogpSiteName: Date.now() } }, null, 2), 'home-stores');
    };
    const expectSettings = async (page, store, want) => {
        await expect.poll(() => now(page).catch(() => null), SLOW).toBe(want);
        await expect.poll(async () => (await file(store).catch(() => ({}))).ogpSiteName, SLOW).toBe(want);
        await expect.poll(() => pending(page), SLOW).toBe(null);
        await page.waitForTimeout(1500);
        expect([await now(page), (await file(store)).ogpSiteName]).toEqual([want, want]);
        await expect(anyBox(page)).toHaveCount(0);
    };
    for (const [name, want] of [[REMOTE, '別の端末の名前'], [LOCAL, '手元の名前']]) {
        test(`箱が出て、［${name}］で選んだ値が両方に残る`, async ({ page }) => {
            const store = await start(page, 'local', {});
            await elsewhere(page, store);
            const hold = await holdWrite(page, 'local');
            await set(page, '#setting-affiliate-id', 'mytag-22'); // 送る保存に、設定のファイルを入れる
            await expect.poll(() => hold.held(), SLOW).toBe(true);
            await set(page, '#setting-ogp-site-name', '手元の名前');
            await page.waitForTimeout(1200);
            await hold.end();
            await expect(box(page)).toBeVisible({ timeout: 15_000 });
            await expect(box(page).locator('.cfm-place')).toContainText('設定');
            expect([await now(page), (await file(store)).ogpSiteName]).toEqual(['手元の名前', '別の端末の名前']);
            await pick(page, name);
            await expectSettings(page, store, want);
            expect((await file(store)).affiliateId).toBe('mytag-22');
        });
    }

    test(`送る前に変えた項目がぶつかった時も、［${REMOTE}］で相手の値が両方に残る`, async ({ page }) => {
        const store = await start(page, 'local', {});
        await elsewhere(page, store);
        await set(page, '#setting-ogp-site-name', '手元の名前'); // 手元の方が、更新時刻は新しい
        await expect(box(page)).toBeVisible({ timeout: 15_000 });
        await pick(page, REMOTE);
        await expectSettings(page, store, '別の端末の名前');
    });
});
