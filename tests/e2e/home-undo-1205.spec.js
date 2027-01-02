// イシュー#1205: ホームでウィジェットを足す・動かす・大きさを変える・外した後の知らせと［元に戻す］(設計書24 R-3・R-7 の順2)。
// ［元に戻す］の後に、保存したファイルの home が操作の前と1文字も変わらない事を、3通りの人 (まだ変えていない・変えた・全部外した) で見る。
// 操作は画面の道だけを通す (アプリの内部は呼ばない)。
import { test, expect } from './helpers/test-base.js';
import { STORES, STORE_LABEL, createHomeStore, openHome, reopen, savedHome, shownIds, removeWidget, resetHome, pressUndo, emptyAdd, emptyText } from './helpers/home-stores.js';
import {
    addByWindow, addAfter, addInHole, pickAndPlace, pickToHole, dragTo, moveByKey, resizeByCorner, resizeBySelect, enterEditMode, undoToasts, labelOf, toastText, cardOf, slotOf
} from './helpers/home-ops.js';

test.use({ actionTimeout: 10_000 });
const WIDTHS = [{ name: '390', width: 390, height: 844 }, { name: '1280', width: 1280, height: 900 }];
const OFF = { id: 'plugin-that-is-off', span: 6, config: { keep: '残す' } };
// 変えた人。数だけの札を前に置くので、どの操作も1画面の中で済む。行ごとの設定・スマホの大きさ・切っているプラグインの行も持つ
const CHANGED = { widgets: [
    { id: 'heading', span: 12, config: { text: '今日の棚' } }, { id: 'counter-total', span: 3, spanMobile: 'half' }, OFF,
    { id: 'counter-shelves', span: 6, spanMobile: 'full' }, { id: 'recent-books', span: 9, spanMobile: 'full' }, { id: 'bookshelf-highlights', span: 12, config: { shelves: ['fixshelf01'] } },
] };
// 空きが残る並び: 蔵書数 (小) の右が空く。最近追加した本・読書統計は空きより広いので、入れると縮む
const HOLE = { widgets: [{ id: 'counter-total', span: 3, spanMobile: 'half' }, { id: 'bookshelf-highlights', span: 12, spanMobile: 'full' }, { id: 'reading-stats', span: 12, spanMobile: 'full' }, { id: 'counter-shelves', span: 6, spanMobile: 'full' }] };
const PEOPLE = { 'まだ変えていない人': undefined, '変えた人': CHANGED, '全部外した人': { widgets: [] } };
const J = (v) => JSON.stringify(v);
const skipNoFolder = (kind, browserName) => test.skip(kind === 'local' && browserName === 'webkit', '端末のフォルダは Chrome・Edge だけの機能 (WebKit には無い)');
const saved = async (store) => J(await savedHome(store));

/** 1つ操作し、知らせの字と保存を見て、［元に戻す］の後に home が前と同じで、画面の並びも前と同じ事を見る */
async function opThenUndo(page, store, text, op) {
    const before = await saved(store);
    const ids = await shownIds(page);
    await op();
    await expect.soft(undoToasts(page), `知らせは1つだけ: ${text}`).toHaveCount(1, { timeout: 3000 });
    if (await undoToasts(page).count()) await expect.soft(toastText(page)).toHaveText(text);
    await expect.poll(() => saved(store), { intervals: [50, 100], message: '操作した並びが保存される' }).not.toBe(before);
    await undoToasts(page).last().locator('.toast-action').click({ timeout: 3000 });
    await expect.poll(() => saved(store)).toBe(before);
    await expect.poll(() => shownIds(page)).toEqual(ids);
}
async function sameAfterReload(page, store, home, ids) {
    await reopen(page);
    await expect.poll(() => shownIds(page)).toEqual(ids);
    expect(await saved(store)).toBe(J(home));
}

for (const W of WIDTHS) {
    test.describe(`ホームの元に戻す ${W.name}`, () => {
        test.use({ viewport: { width: W.width, height: W.height }, hasTouch: W.width <= 900 });

        // ===== 3通りの人 × 保存先3つ =====
        for (const [who, home] of Object.entries(PEOPLE)) for (const kind of STORES) {
            test(`(1) ${who}が足す・動かす・大きさを変える・外す→［元に戻す］で home が前と同じ (${STORE_LABEL[kind]})`, async ({ page, browserName }) => {
                skipNoFolder(kind, browserName);
                test.setTimeout(120_000);
                const store = createHomeStore(kind, { home });
                await openHome(page, store);
                const ids = await shownIds(page);
                expect(await saved(store)).toBe(J(home));
                await opThenUndo(page, store, '「まだ読んでいない本」を追加しました。', async () => {
                    if (!ids.length) { await emptyAdd(page).click(); await slotOf(page, 'unread').click(); } else await addByWindow(page, 'unread');
                });
                if (ids.length) {
                    const a = ids[home ? 1 : 0], b = ids[home ? 2 : 1], big = home ? 'counter-shelves' : 'recent-books';
                    await opThenUndo(page, store, `「${await labelOf(page, b)}」を移動しました。`, () => pickAndPlace(page, b, a));
                    await opThenUndo(page, store, `「${await labelOf(page, big)}」の大きさを変えました。`, () => resizeByCorner(page, big));
                    await opThenUndo(page, store, `「${await labelOf(page, a)}」を外しました。`, () => removeWidget(page, a));
                } else await expect(emptyText(page)).toBeVisible();
                await sameAfterReload(page, store, home, ids);
            });
        }

        // ===== 足す =====
        test('(2) 後ろに追加', async ({ page }) => {
            const store = createHomeStore('hub', { home: CHANGED });
            await openHome(page, store);
            await opThenUndo(page, store, '「まだ読んでいない本」を追加しました。', () => addAfter(page, 'counter-total', 'unread'));
            await sameAfterReload(page, store, CHANGED, await shownIds(page));
        });
        test('(3) 空きの枠から追加 (前の編集モード)', async ({ page }) => {
            await page.addInitScript(() => localStorage.setItem('bookshelf.flag.homeLayoutOps', '0'));
            const store = createHomeStore('hub', { home: HOLE });
            await openHome(page, store);
            await enterEditMode(page);
            await opThenUndo(page, store, '「未評価」を追加しました。', () => addInHole(page, 'counter-unrated'));
            await sameAfterReload(page, store, HOLE, await shownIds(page));
        });
        test('(4) ピン留めメモを足した後 (鍵が後から書かれる) も［元に戻す］で前と同じになる', async ({ page }) => {
            const store = createHomeStore('hub', { home: CHANGED });
            await openHome(page, store);
            const ids = await shownIds(page);
            await addByWindow(page, 'pinned-memo');
            await expect(undoToasts(page)).toHaveCount(1, { timeout: 4000 });
            await expect.poll(async () => (await savedHome(store)).widgets.at(-1).config?.memo, { intervals: [50, 100] }).toBeTruthy();
            await pressUndo(page);
            await expect.poll(() => saved(store)).toBe(J(CHANGED));
            await expect.poll(() => shownIds(page)).toEqual(ids);
        });

        // ===== 動かす =====
        test('(5) 引いて動かす', async ({ page }) => {
            const store = createHomeStore('hub', { home: CHANGED });
            await openHome(page, store);
            await opThenUndo(page, store, '「本棚数」を移動しました。', () => dragTo(page, 'counter-shelves', 'counter-total'));
            await sameAfterReload(page, store, CHANGED, await shownIds(page));
        });
        test('(6) 上下のキーで動かす。読み上げの「N 番目」は残り、［元に戻す］を押したフォーカスはつまみへ戻る', async ({ page }) => {
            const store = createHomeStore('hub', { home: CHANGED });
            await openHome(page, store);
            await opThenUndo(page, store, '「蔵書数」を移動しました。', async () => {
                await moveByKey(page, 'counter-total', 'ArrowDown');
                await expect(page.locator('#dashboard-live')).toContainText('3 番目に移動しました');
                await page.locator('.toast-action', { hasText: '元に戻す' }).focus({ timeout: 4000 });
            });
            await expect(cardOf(page, 'counter-total').locator('.widget-grip')).toBeFocused();
            await sameAfterReload(page, store, CHANGED, await shownIds(page));
        });
        test('(7) 空きの枠へ動かして幅が縮んだ時も、［元に戻す］で位置と幅が戻る', async ({ page }) => {
            const store = createHomeStore('hub', { home: HOLE });
            await openHome(page, store);
            await opThenUndo(page, store, '「読書統計」を移動しました。', async () => {
                await pickToHole(page, 'reading-stats');
                await expect.poll(async () => { const w = (await savedHome(store)).widgets.find((x) => x.id === 'reading-stats'); return W.width <= 900 ? w.spanMobile : w.span; }, { intervals: [50, 100] }).toBe(W.width <= 900 ? 'half' : 9);
            });
            await sameAfterReload(page, store, HOLE, await shownIds(page));
        });
        test('(8) 場所が変わらない置き方では、保存も知らせも無い', async ({ page }) => {
            const store = createHomeStore('hub');
            await openHome(page, store);
            const ids = await shownIds(page);
            await pickAndPlace(page, ids[0], ids[1]);   // 1番目を2番目の前へ = 同じ場所
            await page.waitForTimeout(2000);
            await expect(undoToasts(page)).toHaveCount(0);
            expect(await savedHome(store)).toBeUndefined();
        });

        // ===== 大きさ =====
        test('(9) 大きさの選ぶ欄 (前の編集モード)', async ({ page }) => {
            await page.addInitScript(() => localStorage.setItem('bookshelf.flag.homeLayoutOps', '0'));
            const store = createHomeStore('hub', { home: CHANGED });
            await openHome(page, store);
            await enterEditMode(page);
            await opThenUndo(page, store, '「蔵書数」の大きさを変えました。', () => resizeBySelect(page, 'counter-total', W.width <= 900 ? 'full' : '6'));
            await sameAfterReload(page, store, CHANGED, await shownIds(page));
        });

        // ===== 重なり =====
        test('(10) 送っている途中に押しても、保存先は操作の前と同じ形で終わる', async ({ page }) => {
            const store = createHomeStore('hub');
            await openHome(page, store);
            const ids = await shownIds(page);
            let release, held = 0;
            const gate = new Promise((ok) => { release = ok; });
            await page.route((u) => u.hostname === 'mockhub.test' && u.pathname.startsWith('/data/'), async (r) => { if (r.request().method() === 'GET') return r.fallback(); held++; await gate; return r.fallback(); });
            await pickAndPlace(page, ids[1], ids[0]);
            await expect(undoToasts(page)).toHaveCount(1, { timeout: 4000 });
            await expect.poll(() => held, { intervals: [50] }).toBeGreaterThan(0);
            expect(await savedHome(store)).toBeUndefined();
            await pressUndo(page);
            await expect.poll(() => shownIds(page)).toEqual(ids);
            release();
            await page.waitForTimeout(2500);   // 止めていた1回と、その後の送り直しが済むまで
            await expect.poll(() => saved(store)).toBe(undefined);
            await sameAfterReload(page, store, undefined, ids);
        });
        test('(11) 続けて2回動かすと知らせは1つだけで、［元に戻す］は2回目の前に戻る', async ({ page }) => {
            const store = createHomeStore('hub', { home: CHANGED });
            await openHome(page, store);
            await pickAndPlace(page, 'counter-shelves', 'counter-total');
            await expect(toastText(page)).toHaveText('「本棚数」を移動しました。', { timeout: 4000 });
            await expect.poll(() => saved(store), { intervals: [50, 100] }).not.toBe(J(CHANGED));
            const once = await saved(store);
            await pickAndPlace(page, 'counter-total', 'counter-shelves');
            await expect(undoToasts(page)).toHaveCount(1);
            await expect(toastText(page)).toHaveText('「蔵書数」を移動しました。');
            await expect.poll(() => saved(store), { intervals: [50, 100] }).not.toBe(once);
            await pressUndo(page);
            await expect.poll(() => saved(store)).toBe(once);
        });
        test('(12) 設定を変えると前の知らせは消え、変えた設定が残る', async ({ page }) => {
            const store = createHomeStore('hub', { home: CHANGED });
            await openHome(page, store);
            await pickAndPlace(page, 'counter-shelves', 'counter-total');
            await expect(undoToasts(page)).toHaveCount(1, { timeout: 4000 });
            await cardOf(page, 'heading').locator('.widget-menu-btn').click();
            await page.locator('#widget-op-menu .widget-settings-btn').click();
            const box = page.locator('.widget-settings-panel input').first();
            await box.fill('変えた見出し');
            await box.press('Enter');
            await box.blur();
            await expect(undoToasts(page)).toHaveCount(0, { timeout: 2000 });   // 6秒で自然に消えるより前に消える
            await expect.poll(async () => (await savedHome(store)).widgets.find((w) => w.id === 'heading').config.text).toBe('変えた見出し');
        });
        test('(13) ［最初の並びに戻す］の［元に戻す］で、設定と切っているプラグインの行まで戻る', async ({ page }) => {
            const store = createHomeStore('hub', { home: CHANGED });
            await openHome(page, store);
            await opThenUndo(page, store, '最初の並びに戻しました。', () => resetHome(page));
            await sameAfterReload(page, store, CHANGED, await shownIds(page));
        });

        // 外すだけを単独で見る ((1) は足す所から順に進むので、外すだけが前と同じに戻るかは、直す前の版では (1) から分からない)
        for (const who of ['まだ変えていない人', '変えた人']) {
            test(`(16) ${who}が外す→［元に戻す］で home が前と同じ`, async ({ page }) => {
                const home = PEOPLE[who];
                const store = createHomeStore('hub', { home });
                await openHome(page, store);
                const ids = await shownIds(page);
                await opThenUndo(page, store, `「${await labelOf(page, ids[1])}」を外しました。`, () => removeWidget(page, ids[1]));
                await sameAfterReload(page, store, home, ids);
            });
        }

        // ===== 別の端末の変更が間に入る (保存先の main.json を、相手が書いた版に替える) =====
        const OTHER = { widgets: [{ id: 'counter-unrated', span: 3, spanMobile: 'half' }, { id: 'counter-total', span: 3, spanMobile: 'half' }] };
        const otherDeviceWrites = (store) => {
            const main = JSON.parse(store.state.files.get('private/main.json').content);
            store.state.seq += 1;
            store.state.files.set('private/main.json', { content: J({ ...main, home: OTHER }), etag: `"v${store.state.seq}"` });
        };
        for (const choice of ['remote', 'local']) {
            test(`(14) 別の端末が並びを変えた後に［元に戻す］→箱で${choice === 'remote' ? '保存先の内容を読み込むと、相手の並びが残る' : 'この端末の内容で上書きすると、操作の前に戻る'}`, async ({ page }) => {
                const store = createHomeStore('hub', { home: CHANGED });
                await openHome(page, store);
                await pickAndPlace(page, 'counter-shelves', 'counter-total');
                await expect(undoToasts(page)).toHaveCount(1, { timeout: 4000 });
                await expect.poll(() => saved(store), { intervals: [50, 100] }).not.toBe(J(CHANGED));
                otherDeviceWrites(store);
                await pressUndo(page);
                await expect(page.locator('#sync-conflict-dialog')).toBeVisible({ timeout: 15_000 });
                expect(await saved(store), '選ぶ前に相手の並びを消さない').toBe(J(OTHER));
                await page.locator(`#sync-conflict-dialog .cfm-${choice}`).click();
                await expect.poll(() => saved(store)).toBe(J(choice === 'remote' ? OTHER : CHANGED));
                if (choice === 'remote') await expect.poll(() => shownIds(page)).toEqual(OTHER.widgets.map((w) => w.id));
                await page.waitForTimeout(1500);
                expect(await saved(store)).toBe(J(choice === 'remote' ? OTHER : CHANGED));
            });
        }
        test('(15) 動かした保存がぶつかって保存先の内容を読み込んだ後は、［元に戻す］で相手の並びを消さない', async ({ page }) => {
            const store = createHomeStore('hub', { home: CHANGED });
            await openHome(page, store);
            otherDeviceWrites(store);
            await pickAndPlace(page, 'counter-shelves', 'counter-total');
            await expect(page.locator('#sync-conflict-dialog')).toBeVisible({ timeout: 15_000 });
            await page.locator('#sync-conflict-dialog .cfm-remote').click();
            await expect.poll(() => shownIds(page)).toEqual(OTHER.widgets.map((w) => w.id));
            await expect(undoToasts(page), '並びが替わったら知らせは消えている').toHaveCount(0, { timeout: 1000 });
            await page.waitForTimeout(1500);
            expect(await saved(store)).toBe(J(OTHER));
        });
    });
}
