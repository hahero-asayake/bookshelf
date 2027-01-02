// ログインが切れた時に、帯の［ログインし直す］で戻る道 (イシュー#1208・設計書24 の M-4)。
// 一番守る事: 別のアカウントに前の人の物が1件も入らない。切れている間に直した物は、同じ人が戻った後に保存される。
// 送った数は模擬のハブに届いた要求で数え、アカウントの側は全部のファイルの字を前と後で比べる。
import { test, expect } from './helpers/test-base.js';
import { asinOf, destination, toastsOf, ratingIn, filesOf, contentsOf, settle, star, login, logout, applyHub, switchToB, fillAccount, openSection, box } from './helpers/login-destination.js';
import { ARTICLE, NEW_KEY, band, bootAccount, booksIn, consent, expire, fillFolder, folderFiles, googleButton, openGatedTab, pickFolder, putArticle, recordNotices, relogin, sentWith, stubPicker, applyFolder } from './helpers/relogin.js';
import { openBookMemoInAppEditor, waitForBookMemoEditor, setBookMemoValue, pressBookMemoBack } from './helpers/book-memo.js';
import { enterArtEdit, fillArtTitle } from './helpers/art-editor.js';

test.setTimeout(90_000);
const WAIT = { timeout: 15_000 };
const OTHER = '別のアカウントでログインしたため、保存先を未設定に戻しました。';
const EXPIRED = 'Asayake アカウントのログインが切れました。ログインし直してください。';
const WIDTHS = [[390, 844], [1280, 800]];
const visibleBars = (page) => page.evaluate(() => [...document.querySelectorAll('#app-status-bar .status-row')].filter((e) => e.getClientRects().length).map((e) => e.innerText.replace(/\s+/g, ' ')));
const seen = async (page, text) => expect.poll(async () => (await toastsOf(page)).some((t) => t.startsWith(text)), { ...WAIT, message: `知らせ「${text}」` }).toBe(true);
const inWindow = async (page, loc) => { const r = await loc.boundingBox(); const vp = page.viewportSize(); return !!r && r.y >= 0 && r.y + r.height <= vp.height && r.x >= 0 && r.x + r.width <= vp.width; };
const memoIn = (hub, text) => contentsOf(hub).texts.some((t) => t.includes(text));
const articleIn = (hub) => JSON.parse(hub.files.get('private/publish/articles.json').content).articles.map((a) => a.title);

for (const [width, height] of WIDTHS) test.describe(`幅${width}`, () => {
    test.use({ viewport: { width, height }, hasTouch: width < 900 });

    test(`着く所 ${width}: 帯の［ログインし直す］を押すと、同意のチェックと Google のボタンが窓の中に在る`, async ({ page }) => {
        const w = await bootAccount(page);
        expire(w);
        await star(page, asinOf('A', 2));
        await band(page).first().click();
        await expect(consent(page)).toBeVisible();
        if (!(await consent(page).isChecked())) { await expect.poll(() => inWindow(page, consent(page))).toBe(true); await consent(page).check(); }
        await expect(googleButton(page)).toBeVisible();
        await expect.poll(() => inWindow(page, googleButton(page))).toBe(true);
    });

    test(`同じ人 ${width}: 打っている途中に切れた時、3回までで戻り、保存先は変わらず、直した物が届く`, async ({ page }) => {
        const w = await bootAccount(page);
        expire(w);
        await star(page, asinOf('A', 2));
        expect(await relogin(page)).toBeLessThanOrEqual(3);
        await expect.poll(() => ratingIn(w.hub, asinOf('A', 2)), WAIT).toBe(4);
        expect(await destination(page)).toBe('hub');
        await expect.poll(() => visibleBars(page), WAIT).toEqual([]);
        expect(contentsOf(w.hub).books).toHaveLength(5);
    });

    test(`同じ人 ${width}: 開く前に切れていた時も、同じ帯が出て、3回までで戻り、直した物が届く`, async ({ page }) => {
        const w = await bootAccount(page);
        expire(w);
        await page.reload();
        await settle(page);
        expect((await visibleBars(page)).join()).toContain(EXPIRED);
        await star(page, asinOf('A', 3));
        expect(await relogin(page)).toBeLessThanOrEqual(3);
        await expect.poll(() => ratingIn(w.hub, asinOf('A', 3)), WAIT).toBe(4);
        expect(await destination(page)).toBe('hub');
        await expect.poll(() => visibleBars(page), WAIT).toEqual([]);
    });

    for (const account of ['empty', 'data']) test(`別の人 ${width}・アカウントは${account === 'data' ? '在る' : '空'}: 保存先は未設定に戻り、その人のアカウントへ何も送らず、前の人が戻ると直した物が届く`, async ({ page }) => {
        await recordNotices(page);
        const w = await bootAccount(page);
        expire(w);
        await star(page, asinOf('A', 2));
        const filesA = w.hub.files;
        switchToB(w.hub, account);
        const before = JSON.stringify(filesOf(w.hub));
        await relogin(page);
        await seen(page, OTHER);
        await settle(page);
        expect(await destination(page), '保存先').toBeNull();
        await star(page, asinOf('A', 4));
        await page.reload();
        await settle(page);
        expect(sentWith(w.ctl, 'hk_b'), '別の人の鍵で送った物').toEqual([]);
        expect(JSON.stringify(filesOf(w.hub)), '別の人のアカウントの中身').toBe(before);
        Object.assign(w.hub, { uid: 'uid-a', siteId: 's-a', key: 'hk_a3', email: 'a@example.com' });
        w.hub.files = filesA;
        await logout(page);
        await login(page);
        await expect.poll(() => [ratingIn(w.hub, asinOf('A', 2)), ratingIn(w.hub, asinOf('A', 4))], WAIT).toEqual([4, 4]);
        expect(contentsOf(w.hub).books).toHaveLength(5);
    });
});

test.describe('幅1280', () => {
    test.use({ viewport: { width: 1280, height: 800 } });

    test('送っている途中に切れた時も、同じ人が戻ると直した物が届く', async ({ page }) => {
        const w = await bootAccount(page);
        w.ctl.armed = true;
        await star(page, asinOf('A', 2));
        w.hub.key = NEW_KEY;
        expect(ratingIn(w.hub, asinOf('A', 2)), '切れている間は届いていない').not.toBe(4);
        await relogin(page);
        await expect.poll(() => ratingIn(w.hub, asinOf('A', 2)), WAIT).toBe(4);
    });

    test('切れている間に直した読書ノートが、戻った後に保存される', async ({ page }) => {
        const w = await bootAccount(page);
        await openBookMemoInAppEditor(page, asinOf('A', 1));
        await waitForBookMemoEditor(page, { timeout: 15_000 });
        expire(w);
        await setBookMemoValue(page, '切れた間の読書ノート');
        await page.waitForTimeout(600);
        await pressBookMemoBack(page);
        await star(page, asinOf('A', 2));
        await relogin(page);
        await expect.poll(() => memoIn(w.hub, '切れた間の読書ノート'), { timeout: 25_000 }).toBe(true);
    });

    test('切れている間に直した記事の下書きが、戻った後に保存される', async ({ page }) => {
        const w = await bootAccount(page, { arrange: putArticle });
        await page.evaluate(() => { location.hash = '#/publish'; });
        await page.locator(`#art-list [data-id="${ARTICLE.id}"] [data-act="edit"]`).first().click();
        await enterArtEdit(page);
        expire(w);
        await fillArtTitle(page, '切れた間の題');
        await page.waitForTimeout(4000);
        await page.reload(); // 保存できない間、記事の画面は ← で閉じない (#595)。読み直して出る。下書きは端末に残る
        await settle(page);
        await star(page, asinOf('A', 2));
        await relogin(page);
        await expect.poll(() => articleIn(w.hub), { timeout: 25_000 }).toContain('切れた間の題');
    });

    test('別の人が入った後に前の人が戻った時も、残っていた記事の下書きが、記事を開かなくても保存される', async ({ page }) => {
        const w = await bootAccount(page, { arrange: putArticle });
        await page.evaluate(() => { location.hash = '#/publish'; });
        await page.locator(`#art-list [data-id="${ARTICLE.id}"] [data-act="edit"]`).first().click();
        await enterArtEdit(page);
        expire(w);
        await fillArtTitle(page, '切れた間の題');
        await page.waitForTimeout(4000);
        await page.reload();
        await settle(page);
        const filesA = w.hub.files;
        switchToB(w.hub, 'data');
        const before = JSON.stringify(filesOf(w.hub));
        await relogin(page);
        await page.waitForTimeout(2500);
        await settle(page);
        expect(JSON.stringify(filesOf(w.hub)), '別の人のアカウントの中身').toBe(before);
        Object.assign(w.hub, { uid: 'uid-a', siteId: 's-a', key: 'hk_a3', email: 'a@example.com' });
        w.hub.files = filesA;
        await logout(page);
        await login(page);
        await expect.poll(() => articleIn(w.hub), { timeout: 25_000 }).toEqual(['切れた間の題']);
        expect(sentWith(w.ctl, 'hk_b'), '別の人の鍵で送った物').toEqual([]);
    });

    for (const [name, re] of [['本と評価', /notes\.json|library\.json/], ['読書ノート', /private\/books\//], ['記事の下書き', /articles\.json/]]) test(`戻った後の送り直しで${name}だけが失敗した時、「保存しました」と言わない`, async ({ page }) => {
        await recordNotices(page);
        const w = await bootAccount(page, { arrange: putArticle });
        await openBookMemoInAppEditor(page, asinOf('A', 1));
        await waitForBookMemoEditor(page, { timeout: 15_000 });
        expire(w);
        await setBookMemoValue(page, '切れた間の読書ノート');
        await page.waitForTimeout(600);
        await pressBookMemoBack(page);
        await star(page, asinOf('A', 2));
        w.ctl.fail = re;
        await relogin(page);
        await page.waitForTimeout(6000);
        expect((await toastsOf(page)).filter((t) => /保存しました|保存を再開しました/.test(t))).toEqual([]);
        expect(await destination(page)).toBe('hub');
        // 読書ノートの失敗は、帯ではなく、閉じるまで残る知らせ (［もう一度保存］つき) で出る
        const shown = name === '読書ノート' ? await page.locator('.toast', { hasText: '保存できませんでした' }).count() : (await visibleBars(page)).length;
        if (name !== '記事の下書き') expect(shown, '失敗が画面に残る').toBeGreaterThan(0);
    });

    test('切れている間にほかの端末も変えていた時は、選ぶ窓が出て、選ぶまで何も送らない', async ({ page }) => {
        const w = await bootAccount(page);
        expire(w);
        await star(page, asinOf('A', 2));
        fillAccount(w.hub, 'A', 6, { extras: true, exportDate: '2027-01-01T12:00:00.000Z' });
        w.hub.files.set('private/notes.json', { etag: '"other"', content: JSON.stringify({ notes: { [asinOf('A', 2)]: { rating: 1 } } }) });
        const before = JSON.stringify(filesOf(w.hub));
        await relogin(page);
        await expect(page.locator('#load-conflict-dialog, .cfm-overlay .cfm-box').first()).toBeVisible(WAIT);
        expect(JSON.stringify(filesOf(w.hub))).toBe(before);
    });

    test('プラグインの画面を開いたまま帯を押しても、ログインの所が前に出る', async ({ page }) => {
        const w = await bootAccount(page);
        expire(w);
        await star(page, asinOf('A', 2));
        await page.evaluate(() => { location.hash = '#/plugins'; });
        await expect(page.locator('#plugins-page')).toBeVisible();
        await band(page).first().click();
        await expect(consent(page)).toBeVisible();
        await consent(page).click({ timeout: 5000 }); // 上に別の面が載っていれば押せない
    });

    test('記事の一覧の「ログインが切れています」のボタンからも、ログインの所に着く', async ({ page }) => {
        const w = await bootAccount(page, { arrange: putArticle });
        expire(w);
        await page.evaluate(() => { location.hash = '#/publish'; });
        await page.locator('#art-list .pp-error button').click();
        await expect(consent(page)).toBeVisible();
    });

    test('記事だけを直している時に切れても、一覧の［ログインし直す］で戻れて、読み直さずに直しが届く', async ({ page }) => {
        const w = await bootAccount(page, { arrange: putArticle });
        await page.evaluate(() => { location.hash = '#/publish'; });
        await page.locator(`#art-list [data-id="${ARTICLE.id}"] [data-act="edit"]`).first().click();
        await enterArtEdit(page);
        expire(w);
        await fillArtTitle(page, '切れた間の題');
        await expect(page.locator('#art-save-status.is-error')).toBeVisible(WAIT);
        await page.locator('#art-back').click();
        const leave = page.locator('.cfm-overlay .cfm-ok');
        await leave.click();
        await page.locator('#art-store-notice-btn', { hasText: 'ログインし直す' }).click();
        if (!(await consent(page).isChecked())) await consent(page).click();
        let loads = 0;
        page.on('load', () => { loads += 1; });
        await googleButton(page).click();
        await expect.poll(() => articleIn(w.hub), WAIT).toContain('切れた間の題');
        expect(loads).toBe(0);
        await expect.poll(() => visibleBars(page), WAIT).toEqual([]);
    });

    test('別のタブで別の人が入っても、開いたままのページは、その人の鍵で何も送らない', async ({ page }) => {
        const w = await bootAccount(page);
        expire(w);
        await star(page, asinOf('A', 2));
        switchToB(w.hub, 'data');
        const before = JSON.stringify(filesOf(w.hub));
        const tab = await openGatedTab(page, w);
        await openSection(tab, 'account-section');
        if (!(await consent(tab).isVisible())) await logout(tab);
        await login(tab);
        await settle(tab);
        await star(page, asinOf('A', 3));
        await page.waitForTimeout(2000);
        expect(sentWith(w.ctl, 'hk_b')).toEqual([]);
        expect(JSON.stringify(filesOf(w.hub))).toBe(before);
    });

    test('番号 (uid) の無い古い設定で印も無い人が同じアカウントで入り直すと未設定に戻るが、本は見えたままで、同期から戻せる', async ({ page }) => {
        const w = await bootAccount(page);
        expire(w);
        await page.evaluate(() => {
            const c = JSON.parse(localStorage.getItem('bookshelf_sync'));
            delete c.hub.uid;
            localStorage.setItem('bookshelf_sync', JSON.stringify(c));
            localStorage.removeItem('virtualBookshelf_syncBase');
        });
        await page.reload();
        await settle(page);
        await relogin(page);
        await settle(page);
        expect(await destination(page)).toBeNull();
        await page.evaluate(() => window.bookshelf && (location.hash = '#/'));
        await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('virtualBookshelf_library') || '{"books":[]}').books.length)).toBe(5);
        await applyHub(page);
        await page.waitForTimeout(3000);
        const remote = page.locator('#load-conflict-dialog .cfm-remote');
        if (await remote.isVisible()) await remote.click();
        await settle(page);
        expect(await destination(page)).toBe('hub');
        expect(contentsOf(w.hub).books).toHaveLength(5);
    });
});

// 前に使ったフォルダの口が端末に残っている人 (フォルダの保存先は PC の Chrome・Edge だけ)
test.describe('前のフォルダ', () => {
    test.use({ viewport: { width: 1280, height: 800 } });
    test.skip(({ browserName }) => browserName === 'webkit', 'フォルダの保存先は WebKit では選べない');

    /** フォルダ F (X の本3冊) につなぐ。今の版は選んだだけで決まり、直した後は［変更を適用］で決まる */
    async function connectF(page) {
        await fillFolder(page, 'F', 'X', 3);
        await pickFolder(page, 'F');
        if (await applyFolder(page).isVisible()) await applyFolder(page).click();
        await page.waitForTimeout(2500);
        await settle(page);
        expect(booksIn(await folderFiles(page, 'F'))).toEqual([1, 2, 3].map((i) => asinOf('X', i)));
        expect(await destination(page)).toBe('local');
    }

    for (const how of ['ログアウトした', '切れた後に別の人で入った']) test(`フォルダからアカウントに替えた人が${how}時、保存先は未設定になり、前のフォルダに何も書かない`, async ({ page }) => {
        await stubPicker(page);
        const w = await bootAccount(page, { own: 3 });
        await logout(page);
        await connectF(page);
        await login(page);
        await settle(page);
        await applyHub(page);
        await settle(page);
        const win = page.locator('#load-conflict-dialog .cfm-remote');
        if (await win.isVisible()) { await win.click(); await settle(page); }
        expect(await destination(page)).toBe('hub');
        const before = await folderFiles(page, 'F');
        if (how === 'ログアウトした') await logout(page);
        else { expire(w); await star(page, asinOf('A', 2)); switchToB(w.hub, 'data'); await relogin(page); await settle(page); }
        expect(await destination(page)).toBeNull();
        await star(page, asinOf('A', 3));
        await page.waitForTimeout(2000);
        expect(await folderFiles(page, 'F')).toEqual(before);
    });

    for (const [how, change] of [
        ['印が在る', () => {}],
        ['印が無い', () => { localStorage.removeItem('virtualBookshelf_syncBase'); }],
        ['印も、決めた印も無い', () => { localStorage.removeItem('virtualBookshelf_syncBase'); const c = JSON.parse(localStorage.getItem('bookshelf_sync')); delete c.methodChosen; localStorage.setItem('bookshelf_sync', JSON.stringify(c)); }],
        ['フォルダの名前を変えた', () => { const b = JSON.parse(localStorage.getItem('virtualBookshelf_syncBase')); b.target = 'local:前の名前'; localStorage.setItem('virtualBookshelf_syncBase', JSON.stringify(b)); }]
    ]) test(`フォルダを保存先にしている人は、更新の後も選び直さずにつながる: ${how}`, async ({ page }) => {
        await stubPicker(page);
        await bootAccount(page, { own: 0 });
        await logout(page);
        await connectF(page);
        await page.evaluate(change);
        await page.reload();
        await settle(page);
        expect(await destination(page)).toBe('local');
        await star(page, asinOf('X', 2));
        await expect.poll(async () => (JSON.parse((await folderFiles(page, 'F'))['private/notes.json']).notes[asinOf('X', 2)] || {}).rating, WAIT).toBe(4);
    });
});
test('切れた後に同じ人が戻る時、確認の箱は出ない', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    const w = await bootAccount(page);
    expire(w);
    await star(page, asinOf('A', 2));
    await relogin(page);
    await settle(page);
    await expect(box(page)).toHaveCount(0);
});
