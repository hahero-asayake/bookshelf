// 別の人が使っていた端末でログインした時の設定・除外した本・読込の失敗の知らせ (イシュー#1166)。
// 設定: 前の保存先が別の人の物かもしれない時は、アカウントの側だけで決める。中身の無いアカウントに入れると本人が箱で答えた時
//       (前が GitHub かフォルダ) だけは、本人の引っ越しとして一緒に入れる。
// 除外した本: 「端末に在る」に数え、黙って落とさない・黙って入れない。箱は数を書かずに「データ」とだけ書く。
import { test, expect } from './helpers/test-base.js';
import {
    EMAIL, EXCLUDED, MARK, asinOf, prepare, login, applyHub, box, star, settle, destination, toastsOf, boxesOf, contentsOf, filesOf, ratingIn
} from './helpers/login-destination.js';
import { openSettingsByClick, escapeOutOfSettings } from './helpers/settings.js';

test.setTimeout(150_000);
const WAIT = { timeout: 30_000 };
const DECLINED = '何も送らず、保存先は未設定のままです。';
const B = `Asayake アカウント（${EMAIL.B}）`;
const json = (hub, path) => { const f = hub.files.get(path); return f ? JSON.parse(f.content) : {}; };
const putSettings = (hub, data) => { hub.seq += 1; hub.files.set('private/settings.json', { content: JSON.stringify(data), etag: `"v${hub.seq}"` }); };
/** アカウントに付けた初めの値は空の字なので、無いのと同じに扱う */
const tagIn = (settings) => (settings || {}).affiliateId || null;
const device = (page) => page.evaluate(() => ({
    data: JSON.parse(localStorage.getItem('virtualBookshelf_userData') || '{}'),
    prefs: JSON.parse(localStorage.getItem('virtualBookshelf_deviceSettings') || '{}')
}));
const expectToast = (page, text) => expect.poll(async () => (await toastsOf(page)).some((t) => t.startsWith(text)), { ...WAIT, message: `知らせ「${text}」` }).toBe(true);
const conflict = (page) => page.locator('#load-conflict-dialog');

/** 前の人の設定: 公開に付くタグと、この端末の見た目の好み */
const PREV = { settings: { affiliateId: 'prev-person-22', _updatedAt: { affiliateId: 1900000000000, 'bookOrder:all': 1900000000000 } }, prefs: { defaultView: 'list', sortOrder: 'title', sortDirection: 'asc', coverSize: 'large' } };
const FIRST = { defaultView: 'covers', sortOrder: 'custom', coverSize: 'medium' };

for (const vp of [{ name: 'スマホ 390', viewport: { width: 390, height: 844 }, hasTouch: true }, { name: 'パソコン 1280', viewport: { width: 1280, height: 800 }, hasTouch: false }]) {
    test.describe(vp.name, () => {
        test.describe.configure({ mode: 'parallel' });
        test.use({ viewport: vp.viewport, hasTouch: vp.hasTouch });

        for (const [prev, name] of [['account', '別のアカウント'], ['github', 'GitHub'], ['folder', 'フォルダ']]) {
            const moves = prev !== 'account'; // 本人の引っ越し (箱で答えた時だけ)
            test(`設定・前が${name}・アカウントが空・箱で「入れる」: ${moves ? '前の設定も一緒に入る' : '前の人の設定は入らない'}`, async ({ page }) => {
                const { hub } = await prepare(page, { mark: 'none', device: { books: 2, markTarget: MARK[prev], ...PREV }, account: 'empty' });
                await login(page);
                await expectToast(page, 'Asayake アカウントにログインしました');
                await applyHub(page);
                await expect(box(page)).toBeVisible(WAIT);
                await box(page).locator('.cfm-ok').click();
                await expect.poll(() => contentsOf(hub).books.length, WAIT).toBe(2);
                await settle(page);
                const want = moves ? 'prev-person-22' : null;
                expect(tagIn(json(hub, 'private/settings.json')), 'アカウントの設定').toBe(want);
                let d = await device(page);
                expect(tagIn(d.data.settings), '端末の設定').toBe(want);
                expect(d.prefs).toMatchObject(moves ? PREV.prefs : FIRST);
                await page.reload(); // 開き直しても、前の人の設定が控えから戻らない
                await settle(page);
                d = await device(page);
                expect(tagIn(d.data.settings), '開き直した後').toBe(want);
                expect(d.prefs).toMatchObject(moves ? PREV.prefs : FIRST);
                expect(tagIn(json(hub, 'private/settings.json'))).toBe(want);
            });

            test(`設定・前が${name}・端末に本が無い: 聞かずに決まり、前の人の設定は入らない`, async ({ page }) => {
                const { hub } = await prepare(page, { mark: 'none', device: { markTarget: MARK[prev], ...PREV }, account: 'empty' });
                await login(page);
                await expect.poll(() => destination(page).catch(() => null), WAIT).toBe('hub');
                await settle(page);
                expect(await boxesOf(page), '出た箱').toEqual([]);
                expect(tagIn(json(hub, 'private/settings.json'))).toBe(null);
                const d = await device(page);
                expect(tagIn(d.data.settings)).toBe(null);
                expect(d.prefs).toMatchObject(FIRST);
            });

            test(`設定・前が${name}・アカウントに在る: アカウントの設定と並び順だけになる`, async ({ page }) => {
                const { hub } = await prepare(page, { mark: 'none', device: { books: 2, markTarget: MARK[prev], ...PREV }, account: 'data' });
                putSettings(hub, { version: '2.0', affiliateId: 'account-b-22' });
                const before = contentsOf(hub);
                await login(page);
                await expectToast(page, 'Asayake アカウントにログインしました');
                await applyHub(page);
                await settle(page);
                await expect(box(page)).toHaveCount(0);
                const d = await device(page);
                expect(tagIn(d.data.settings), '端末の設定').toBe('account-b-22');
                expect(d.data.settings.sortOrder).toBe('custom');
                expect(d.prefs).toMatchObject(FIRST);
                expect(d.data.bookOrder.all).toEqual([1, 2, 3].map((i) => asinOf('B', i)));
                await star(page, asinOf('B', 2));
                await expect.poll(() => ratingIn(hub, asinOf('B', 2)), WAIT).toBe(4);
                expect(tagIn(json(hub, 'private/settings.json')), 'アカウントの設定').toBe('account-b-22');
                expect(contentsOf(hub).books).toEqual(before.books);
            });
        }

        test('設定・印が無い人: 本人の設定として、そのまま入る', async ({ page }) => {
            const { hub } = await prepare(page, { mark: 'none', device: { books: 2, ...PREV }, account: 'empty' });
            await login(page);
            await box(page).locator('.cfm-ok').click(WAIT);
            await expect.poll(() => contentsOf(hub).books.length, WAIT).toBe(2);
            await settle(page);
            expect(tagIn(json(hub, 'private/settings.json'))).toBe('prev-person-22');
            expect((await device(page)).prefs).toMatchObject(PREV.prefs);
        });

        // ===== 除外した本 =====
        const expectExcludedKept = async (page, hub) => {
            expect(json(hub, 'private/exclusions.json').excludedASINs, 'アカウントの除外の番号').toEqual([EXCLUDED.asin]);
            expect(json(hub, 'private/library.json').books.filter((b) => b.asin === EXCLUDED.asin).map((b) => b.title), 'アカウントの除外した本の書誌').toEqual([EXCLUDED.title]);
            const { _storage: st } = (await device(page)).data;
            expect(st.exclusions, '端末の除外の番号').toEqual([EXCLUDED.asin]);
            expect((st.excludedBooks || []).map((b) => b.title), '端末の除外した本の書誌').toEqual([EXCLUDED.title]);
        };

        for (const [what, dev, name, list] of [['除外した本だけ', { excluded: true }, '除外した本', '除外した本 1冊'], ['本と、除外した本', { books: 2, excluded: true }, 'データ', '本 2冊、除外した本 1冊']]) {
            test(`除外・印が無い・端末に${what}が在る: 「${list}」と書いた箱で聞き、［保存する］で番号と書誌が両方に残る`, async ({ page }) => {
                const { hub } = await prepare(page, { mark: 'none', device: dev, account: 'empty' });
                await login(page);
                await expect(box(page).locator('.cfm-title')).toHaveText(`この端末の${name}を、Asayake アカウントに保存しますか？`, WAIT);
                expect((await box(page).locator('.cfm-message').innerText()).replace(/\s+/g, ' ').trim()).toBe(`この端末の${list}を、${B}に保存します。 保存しない時、${name}はこの端末の中だけに残ります。`);
                await box(page).locator('.cfm-ok').click();
                await expect.poll(() => (json(hub, 'private/exclusions.json').excludedASINs || []).length, WAIT).toBe(1);
                await settle(page);
                await expectExcludedKept(page, hub);
                await page.reload();
                await settle(page);
                await expectExcludedKept(page, hub);
            });
        }

        test('除外・印が無い・アカウントに在る: 黙って落とさず、選ぶ窓を出す', async ({ page }) => {
            const { hub } = await prepare(page, { mark: 'none', device: { excluded: true }, account: 'data' });
            const before = filesOf(hub);
            await login(page);
            await expect(conflict(page)).toBeVisible(WAIT);
            await page.keyboard.press('Escape');
            await expectToast(page, DECLINED);
            await settle(page);
            expect(filesOf(hub)).toEqual(before);
            expect((await device(page)).data._storage.exclusions).toEqual([EXCLUDED.asin]);
        });

        for (const [how, account] of [['［キャンセル］', 'blank'], ['箱を選ばずに閉じる', 'blank'], ['ログインしただけ', 'data']]) {
            test(`除外・前が別のアカウント・${how}: 保存先に触らず、端末の除外も残る`, async ({ page }) => {
                const { hub } = await prepare(page, { mark: 'none', device: { excluded: true, markTarget: MARK.account }, account });
                const before = filesOf(hub);
                await login(page);
                await expectToast(page, 'Asayake アカウントにログインしました');
                if (how !== 'ログインしただけ') {
                    await applyHub(page);
                    await expect(box(page).locator('.cfm-title')).toHaveText('別のアカウントで使っていたデータを、このアカウントに入れますか？', WAIT);
                    await expect(box(page).locator('.cfm-message')).toContainText('別のアカウントで使っていた除外した本 1冊があります。');
                    if (how === '［キャンセル］') await box(page).locator('.cfm-cancel').click();
                    else await page.keyboard.press('Escape');
                    await expectToast(page, DECLINED);
                }
                await settle(page);
                expect(await destination(page), '保存先').toBe(null);
                expect(filesOf(hub), 'アカウントの全部のファイル').toEqual(before);
                expect((await device(page)).data._storage.exclusions).toEqual([EXCLUDED.asin]);
            });
        }

        // ===== 読込の失敗の知らせ =====
        test('読込の失敗: 設定の一覧にも同じ行と［再試行］が1つ出て、本棚の画面と二重に出ない。保存先は未設定へ戻らない', async ({ page }) => {
            const { gate } = await prepare(page, { mark: 'same', account: 'data' });
            await login(page);
            await expectToast(page, 'ログインし、保存先を Asayake アカウントに戻しました。');
            await settle(page);
            await escapeOutOfSettings(page); // ログインの読み直しの後は設定が開いたまま。ホームから始める
            await page.locator('#settings-modal').waitFor({ state: 'hidden' });
            gate.failReads = true;
            await page.reload();
            const row = page.locator('[data-load-failure]');
            await expect(row).toBeVisible({ timeout: 60_000 });
            const text = await row.innerText();
            await expect(page.locator('#app-status-bar > [data-load-failure]'), 'ホームでは今までの所').toHaveCount(1);
            await openSettingsByClick(page);
            await expect(row, '設定でも行は1つ').toHaveCount(1);
            expect(await row.innerText()).toBe(text);
            // 設定の面の前に出ていて、押せる (重なりは elementFromPoint で見る)
            const onTop = () => row.evaluate((el) => [el, el.querySelector('button')].every((e) => { const r = e.getBoundingClientRect(); return el.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)); }));
            await expect.poll(onTop, WAIT).toBe(true);
            await page.locator('#settings-master .settings-cat[data-cat="sync-section"]').click();
            await expect.poll(onTop, { ...WAIT, message: '「同期」には自分の行が在るので、前に出さない' }).toBe(false);
            await expect(page.locator('#sync-section').getByRole('button', { name: '再試行', exact: true })).toHaveCount(1);
            await page.locator('#settings-back').click();
            await expect.poll(onTop, WAIT).toBe(true);
            await escapeOutOfSettings(page);
            await expect(page.locator('#app-status-bar > [data-load-failure]'), '閉じると元の所へ戻る').toHaveCount(1);
            expect(await destination(page), '保存先').toBe('hub');
            await openSettingsByClick(page);
            gate.failReads = false;
            await row.getByRole('button', { name: '再試行', exact: true }).click();
            await expect(row).toHaveCount(0, WAIT);
            expect(await destination(page)).toBe('hub');
        });
    });
}
