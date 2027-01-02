// ログインした時に保存先を決める (イシュー#1166・設計書24 の N-3 の場合分けの表・M-4 の「ログインし直した後」)。
// 一番守る事: 別のアカウントに前の人の物が1件も入らない。アカウントの中身を空の端末で上書きしない。
//
// どの行も、保存先が決まった後か、断った後に、星を1つ付けるところまで通し、アカウントの側のファイルを前と後で比べる
// (断った直後は0件でも、次の保存で端末の本が全部入る不具合が在ったため。ADR-274・イシュー#1150)。
// 端末の印 (最後に合わせた保存先) は値を書き込まず、前の人 (A) がハブで使ってログアウトする道で付ける。
// 送った数は模擬のハブに届いた要求で数える。画面の操作だけで通す (アプリの内部は読まない)。
import { test, expect } from './helpers/test-base.js';
import {
    EMAIL, ADDED, asinOf, prepare, login, applyHub, box, star, starRow, addBook, shownBooks, settle,
    destination, toastsOf, boxesOf, contentsOf, ratingIn, sentOf, fillAccount, filesOf, KEPT_FILE
} from './helpers/login-destination.js';

test.setTimeout(90_000);
const WAIT = { timeout: 12_000 };

const TOAST = {
    decided: '保存先を Asayake アカウントにしました。',
    restored: 'ログインし、保存先を Asayake アカウントに戻しました。',
    declined: '何も送らず、保存先は未設定のままです。',
    unreadable: 'ログインしました。データを読み込めなかったため、保存先は未設定のままです。',
    loggedIn: 'Asayake アカウントにログインしました'
};
const B = `Asayake アカウント（${EMAIL.B}）`;
const C1 = {
    books: ['この端末の本を、Asayake アカウントに保存しますか？', `この端末の本 1冊を、${B}に保存します。 保存しない時、本はこの端末の中だけに残ります。`],
    shelves: ['この端末の本棚を、Asayake アカウントに保存しますか？', `この端末の本棚 2個を、${B}に保存します。 保存しない時、本棚はこの端末の中だけに残ります。`],
    notes: ['この端末のひとこと・評価を、Asayake アカウントに保存しますか？', `この端末のひとこと・評価 3件を、${B}に保存します。 保存しない時、ひとこと・評価はこの端末の中だけに残ります。`],
    mixed: ['この端末のデータを、Asayake アカウントに保存しますか？', `この端末の本 5冊、本棚 1個、ひとこと・評価 3件を、${B}に保存します。 保存しない時、データはこの端末の中だけに残ります。`]
};
const C2 = ['別のアカウントで使っていた本を、このアカウントに入れますか？', `この端末には、別のアカウントで使っていた本が 5冊あります。 進むと、5冊を ${B}に保存します。 キャンセルすると何も送らず、保存先は未設定のままです。`];

const flat = async (loc) => (await loc.innerText()).replace(/\s+/g, ' ').trim();
async function expectBox(page, [title, message], [no, yes]) {
    await expect(box(page)).toBeVisible(WAIT);
    await expect(box(page).locator('.cfm-title')).toHaveText(title);
    expect(await flat(box(page).locator('.cfm-message'))).toBe(message);
    await expect(box(page).locator('.cfm-cancel')).toHaveText(no);
    await expect(box(page).locator('.cfm-ok')).toHaveText(yes);
    await expect(box(page).locator('.cfm-ok')).toHaveClass(/btn-primary/);
    // 箱の値 (設計書24 の N-3): 題18・本文14・ボタンは高さ36・角8。スマホは左右16を空ける
    await expect(box(page).locator('.cfm-title')).toHaveCSS('font-size', '18px');
    await expect(box(page).locator('.cfm-message')).toHaveCSS('font-size', '14px');
    for (const b of ['.cfm-cancel', '.cfm-ok']) {
        await expect(box(page).locator(b)).toHaveCSS('border-radius', '8px');
        await expect.poll(async () => Math.round((await box(page).locator(b).boundingBox()).height)).toBe(36);
    }
    if (page.viewportSize().width === 390) await expect.poll(async () => { const r = await box(page).boundingBox(); return [Math.round(r.x), Math.round(r.x + r.width)]; }).toEqual([16, 374]);
}
const conflict = (page) => page.locator('#load-conflict-dialog');
/** 知らせが出て、画面に見えている (読み直す直前のページに一瞬だけ出て消える物は、見えた事にしない) */
async function expectToast(page, text) {
    await expect.poll(async () => (await toastsOf(page)).some((t) => t.startsWith(text)), { ...WAIT, intervals: [100], message: `知らせ「${text}」が出る` }).toBe(true);
    await page.waitForTimeout(300); // 読み直しが始まっていれば、前のページはもう無い
    await expect(page.locator('.toast', { hasText: text }).first(), `知らせ「${text}」が見える`).toBeVisible();
}
const countToast = async (page, text) => (await toastsOf(page)).filter((t) => t.startsWith(text)).length;

/** 保存先がアカウントに決まった。知らせは1つだけで、「ログインしました」と2つ並べない */
async function expectDecided(page, text) {
    await expectToast(page, text);
    await settle(page);
    expect(await destination(page), '保存先').toBe('hub');
    expect(await countToast(page, text), '決まった知らせの数').toBe(1);
    const others = (await toastsOf(page)).filter((t) => t.startsWith(TOAST.loggedIn) && !t.startsWith(text));
    expect(others, '「ログインしました」の知らせ').toEqual([]);
}
/** 断った後・決まらなかった後: 未設定のままで、星を付けても読み直しても、アカウントへ何も送らない */
async function expectNothingSent(page, hub, before, asin) {
    await settle(page);
    expect(await destination(page), '保存先').toBe(null);
    expect.soft(sentOf(hub), '断った直後').toEqual(before.sent);
    if (asin === ADDED) await addBook(page);
    await star(page, asin);
    expect.soft(sentOf(hub), '星を付けた後').toEqual(before.sent);
    await page.reload();
    await settle(page);
    await expect(box(page)).toHaveCount(0);
    expect(await shownBooks(page), '端末の本').toContain(asin);
    await page.locator(`#bookshelf .book-item[data-asin="${asin}"]`).click();
    await expect(starRow(page, asin)).toHaveAttribute('data-current-rating', '4');
    expect(sentOf(hub), '読み直した後').toEqual(before.sent);
    expect(contentsOf(hub), 'アカウントの中身').toEqual(before.contents);
}
/** 決まった後: 星を付けると、アカウントに届く。星のほかの中身は want のまま */
async function expectStarReaches(page, hub, asin, want) {
    await star(page, asin);
    await expect.poll(() => ratingIn(hub, asin), { ...WAIT, message: '星がアカウントに届く' }).toBe(4);
    const { notes, ...rest } = contentsOf(hub);
    const { notes: wantNotes, ...wantRest } = want;
    expect(rest, '本・本棚・読書ノート').toEqual(wantRest);
    const row = wantNotes.find(([a]) => a === asin);
    expect(notes, 'ひとことと評価').toEqual([...wantNotes.filter(([a]) => a !== asin), [asin, { ...(row ? row[1] : {}), rating: 4 }]].sort());
}
const snap = (hub) => ({ sent: sentOf(hub), contents: contentsOf(hub) });
const EMPTY = { books: [], shelves: [], notes: [], texts: [] };
const titled = (who, n) => Array.from({ length: n }, (_, i) => `${asinOf(who, i + 1)} ${who}の本${i + 1}`);
const B_BOOKS = [1, 2, 3].map((i) => asinOf('B', i));

for (const vp of [{ name: 'スマホ 390', viewport: { width: 390, height: 844 }, hasTouch: true }, { name: 'パソコン 1280', viewport: { width: 1280, height: 800 }, hasTouch: false }]) {
    test.describe(vp.name, () => {
        test.describe.configure({ mode: 'parallel' });
        test.use({ viewport: vp.viewport, hasTouch: vp.hasTouch });

        test('(a) 端末に何も無い・アカウントが空: 聞かずに保存先が決まる。初めて開いてから押すのは4回', async ({ page }) => {
            const { hub } = await prepare(page, { mark: 'none', account: 'empty' });
            await page.locator('#dashboard-welcome button[data-dw="sync"]').click();
            await page.locator('#hub-goto-account').click();
            await page.locator('#account-consent-check').click();
            await page.locator('#account-gsi-button .gis-mock-button').click();
            await expectDecided(page, TOAST.decided);
            expect(await boxesOf(page), '出た箱').toEqual([]);
            await addBook(page);
            await expectStarReaches(page, hub, ADDED, { ...EMPTY, books: [`${ADDED} 手で足した本`] });
        });

        test('(b) 端末に何も無い・アカウントに在る: 聞かずに決まり、アカウントの本が出る。アカウントの中身は変わらない', async ({ page }) => {
            const { hub } = await prepare(page, { mark: 'none', account: 'data' });
            const before = snap(hub);
            await login(page);
            await expectDecided(page, TOAST.decided);
            expect(await boxesOf(page), '出た箱').toEqual([]);
            expect(contentsOf(hub), '決まった後のアカウント').toEqual(before.contents);
            expect(await shownBooks(page)).toEqual(B_BOOKS);
            await expectStarReaches(page, hub, asinOf('B', 2), before.contents);
        });

        for (const [what, device, text, asin] of [
            ['本だけ', { books: 1 }, C1.books, asinOf('X')],
            ['本棚だけ', { shelves: 2 }, C1.shelves, ADDED],
            ['ひとことと評価だけ', { notes: 3 }, C1.notes, ADDED],
            ['2種類以上', { books: 5, shelves: 1, notes: 3 }, C1.mixed, asinOf('X', 4)]
        ]) {
            test(`(c1) 端末に${what}が在る・印が無い・アカウントが空: 数を書いた箱で聞き、［保存しない］で何も送らない`, async ({ page }) => {
                const { hub } = await prepare(page, { mark: 'none', device, account: 'empty' });
                const before = snap(hub);
                await login(page);
                await expectBox(page, text, ['保存しない', '保存する']);
                expect(await destination(page), '箱が出ている間の保存先').toBe(null);
                expect(sentOf(hub), '箱が出ている間').toEqual(before.sent);
                await box(page).locator('.cfm-cancel').click();
                await expectToast(page, TOAST.declined);
                await expectNothingSent(page, hub, before, asin);
            });

            test(`(c1) 端末に${what}が在る: ［保存する］で端末の物がアカウントに入り、保存先が決まる`, async ({ page }) => {
                const { hub } = await prepare(page, { mark: 'none', device, account: 'empty' });
                await login(page);
                await expectBox(page, text, ['保存しない', '保存する']);
                await box(page).locator('.cfm-ok').click();
                await expectDecided(page, TOAST.decided);
                expect(await boxesOf(page), '箱は1回だけ').toHaveLength(1);
                await expect.poll(() => { const c = contentsOf(hub); return [c.books.length, c.shelves.length, c.notes.length]; }, { ...WAIT, message: '端末の物がアカウントに入る' }).toEqual([device.books || 0, device.shelves || 0, device.notes || 0]);
                const inHub = contentsOf(hub);
                if (asin === ADDED) { await addBook(page); inHub.books = [`${ADDED} 手で足した本`]; }
                await expectStarReaches(page, hub, asin, inHub);
            });
        }

        test('(c1) 箱を選ばずに閉じても (Esc)、何も送らず未設定のまま', async ({ page }) => {
            const { hub } = await prepare(page, { mark: 'none', device: { books: 1 }, account: 'empty' });
            const before = snap(hub);
            await login(page);
            await expectBox(page, C1.books, ['保存しない', '保存する']);
            await page.keyboard.press('Escape');
            await expectToast(page, TOAST.declined);
            await expectNothingSent(page, hub, before, asinOf('X'));
        });

        test('(c2) 前の人の本が在る・アカウントが空: ログインの後は何も聞かず、未設定のまま。何も送らない', async ({ page }) => {
            const { hub } = await prepare(page, { mark: 'other', account: 'empty' });
            const before = snap(hub);
            await login(page);
            await expectToast(page, TOAST.loggedIn);
            await settle(page);
            await expect(box(page)).toHaveCount(0);
            await expectNothingSent(page, hub, before, asinOf('A'));
        });

        test('(c2) 自分で「同期」から進むと、冊数を書いた箱が出る。［キャンセル］で何も送らない', async ({ page }) => {
            const { hub } = await prepare(page, { mark: 'other', account: 'empty' });
            const before = snap(hub);
            await login(page);
            await expectToast(page, TOAST.loggedIn);
            await applyHub(page);
            await expectBox(page, C2, ['キャンセル', '5冊を保存する']);
            expect(sentOf(hub), '箱が出ている間').toEqual(before.sent);
            await box(page).locator('.cfm-cancel').click();
            await expectToast(page, TOAST.declined);
            await expectNothingSent(page, hub, before, asinOf('A'));
        });

        test('(c2) 箱を選ばずに閉じても (Esc)、何も送らず未設定のまま', async ({ page }) => {
            const { hub } = await prepare(page, { mark: 'other', account: 'empty' });
            const before = snap(hub);
            await login(page);
            await expectToast(page, TOAST.loggedIn);
            await applyHub(page);
            await expectBox(page, C2, ['キャンセル', '5冊を保存する']);
            await page.keyboard.press('Escape');
            await expectToast(page, TOAST.declined);
            await expectNothingSent(page, hub, before, asinOf('A'));
        });

        test('(c2) 箱で［5冊を保存する］を選んだ時だけ、前の人の本が入る', async ({ page }) => {
            const { hub } = await prepare(page, { mark: 'other', account: 'empty' });
            await login(page);
            await expectToast(page, TOAST.loggedIn);
            await applyHub(page);
            await expectBox(page, C2, ['キャンセル', '5冊を保存する']);
            await box(page).locator('.cfm-ok').click();
            await settle(page);
            await expect.poll(() => contentsOf(hub).books, WAIT).toEqual(titled('A', 5));
            await expectStarReaches(page, hub, asinOf('A'), { ...EMPTY, books: titled('A', 5) });
        });

        // 初期化だけ済んで中身の無いアカウント ((a) で決まった後など) は、空のアカウントと同じに扱う。箱で聞いてから入れる
        test('中身の無いアカウント・端末に本・印が無い: (c1) の箱で聞き、［保存しない］でアカウントのファイルは1字も変わらない', async ({ page }) => {
            const { hub } = await prepare(page, { mark: 'none', device: { books: 1 }, account: 'blank' });
            const before = snap(hub), files = filesOf(hub);
            await login(page);
            await expectBox(page, C1.books, ['保存しない', '保存する']);
            expect(sentOf(hub), '箱が出ている間').toEqual(before.sent);
            await box(page).locator('.cfm-cancel').click();
            await expectToast(page, TOAST.declined);
            await expectNothingSent(page, hub, before, asinOf('X'));
            expect(filesOf(hub), 'アカウントの全部のファイル').toEqual(files);
        });

        test('中身の無いアカウント・端末に本・印が無い: ［保存する］で端末の本が入り、アカウントに在ったファイルは残る', async ({ page }) => {
            const { hub } = await prepare(page, { mark: 'none', device: { books: 1 }, account: 'blank' });
            const kept = hub.files.get(KEPT_FILE).content;
            await login(page);
            await expectBox(page, C1.books, ['保存しない', '保存する']);
            await box(page).locator('.cfm-ok').click();
            await expectDecided(page, TOAST.decided);
            await expect.poll(() => contentsOf(hub).books, WAIT).toEqual(titled('X', 1));
            expect(hub.files.get(KEPT_FILE).content, 'アカウントに在ったファイル').toBe(kept);
            await expectStarReaches(page, hub, asinOf('X'), { ...EMPTY, books: titled('X', 1) });
        });

        test('中身の無いアカウント・前の人の本が在る: 自分で「同期」から進むと (c2) の箱が出て、［キャンセル］でアカウントのファイルは1字も変わらない', async ({ page }) => {
            const { hub } = await prepare(page, { mark: 'other', account: 'blank' });
            const before = snap(hub), files = filesOf(hub);
            await login(page);
            await expectToast(page, TOAST.loggedIn);
            await settle(page);
            await expect(box(page)).toHaveCount(0);
            expect(await destination(page), 'ログインの後の保存先').toBe(null);
            await applyHub(page);
            await expectBox(page, C2, ['キャンセル', '5冊を保存する']);
            expect(sentOf(hub), '箱が出ている間').toEqual(before.sent);
            await box(page).locator('.cfm-cancel').click();
            await expectToast(page, TOAST.declined);
            await expectNothingSent(page, hub, before, asinOf('A'));
            expect(filesOf(hub), 'アカウントの全部のファイル').toEqual(files);
        });

        test('中身の無いアカウント・前の人の本が在る: 箱で［5冊を保存する］を選んだ時だけ入り、アカウントに在ったファイルは残る', async ({ page }) => {
            const { hub } = await prepare(page, { mark: 'other', account: 'blank' });
            const kept = hub.files.get(KEPT_FILE).content;
            await login(page);
            await expectToast(page, TOAST.loggedIn);
            await applyHub(page);
            await expectBox(page, C2, ['キャンセル', '5冊を保存する']);
            await box(page).locator('.cfm-ok').click();
            await settle(page);
            await expect.poll(() => contentsOf(hub).books, WAIT).toEqual(titled('A', 5));
            expect(hub.files.get(KEPT_FILE).content, 'アカウントに在ったファイル').toBe(kept);
            await expectStarReaches(page, hub, asinOf('A'), { ...EMPTY, books: titled('A', 5) });
        });

        test('(d1) 端末に本・印が無い・アカウントに在る: 選ぶ窓が出て、選ばずに閉じると未設定に戻り、何も送らない', async ({ page }) => {
            const { hub } = await prepare(page, { mark: 'none', device: { books: 1 }, account: 'data' });
            const before = snap(hub);
            await login(page);
            await expect(conflict(page)).toBeVisible(WAIT);
            expect(sentOf(hub), '窓が出ている間').toEqual(before.sent);
            await page.keyboard.press('Escape');
            await expectToast(page, TOAST.declined);
            await expectNothingSent(page, hub, before, asinOf('X'));
        });

        test('(d1) 窓で「保存先の内容を読み込む」を選ぶと、アカウントの本が出て、アカウントの中身は変わらない', async ({ page }) => {
            const { hub } = await prepare(page, { mark: 'none', device: { books: 1 }, account: 'data' });
            const before = snap(hub);
            await login(page);
            await expect(conflict(page)).toBeVisible(WAIT);
            await conflict(page).locator('.cfm-remote').click();
            await expectDecided(page, TOAST.decided);
            expect(contentsOf(hub)).toEqual(before.contents);
            expect(await shownBooks(page)).toEqual(B_BOOKS);
            await expectStarReaches(page, hub, asinOf('B', 2), before.contents);
        });

        test('(d2) 前の人の本が在る・アカウントに在る: ログインの後は何も聞かず、未設定のまま。アカウントの中身は変わらない', async ({ page }) => {
            const { hub } = await prepare(page, { mark: 'other', account: 'data' });
            const before = snap(hub);
            await login(page);
            await expectToast(page, TOAST.loggedIn);
            await settle(page);
            await expect(box(page)).toHaveCount(0);
            await expectNothingSent(page, hub, before, asinOf('A'));
        });

        // 同意のチェックを端末の変更に数えない (M-4 の条件1) ので、窓は出ない
        test('(d2) 自分で「同期」から進むと、アカウントの本が出る。前の人の本は入らない', async ({ page }) => {
            const { hub } = await prepare(page, { mark: 'other', account: 'data' });
            const before = snap(hub);
            await login(page);
            await expectToast(page, TOAST.loggedIn);
            await applyHub(page);
            await settle(page);
            await expect(box(page)).toHaveCount(0);
            expect(await destination(page)).toBe('hub');
            expect(contentsOf(hub)).toEqual(before.contents);
            expect(await shownBooks(page)).toEqual(B_BOOKS);
            await expectStarReaches(page, hub, asinOf('B', 2), before.contents);
        });

        test('印が同じ: 前の保存先に戻り、その後の星がアカウントに届く', async ({ page }) => {
            const { hub } = await prepare(page, { mark: 'same', account: 'data', extras: true });
            const before = snap(hub);
            await login(page);
            await expectDecided(page, TOAST.restored);
            await expect(box(page)).toHaveCount(0);
            expect(contentsOf(hub)).toEqual(before.contents);
            await expectStarReaches(page, hub, asinOf('A', 4), before.contents);
        });

        test('印が同じ・ほかの端末だけがアカウントを変えた: 同意のチェックだけでは選ぶ窓が出ず、新しい中身が出る', async ({ page }) => {
            const { hub } = await prepare(page, { mark: 'same', account: 'data' });
            fillAccount(hub, 'A', 6, { extras: false, exportDate: '2027-01-01T12:00:00.000Z' });
            const before = snap(hub);
            await login(page);
            await expectDecided(page, TOAST.restored);
            expect(await boxesOf(page), '出た箱 (ログアウトの確認だけ)').toHaveLength(1);
            expect(contentsOf(hub)).toEqual(before.contents);
            expect(await shownBooks(page)).toHaveLength(6);
            await expectStarReaches(page, hub, asinOf('A', 6), before.contents);
        });

        test('印が別・端末に何も無い・アカウントが空: 聞かずに決まる', async ({ page }) => {
            const { hub } = await prepare(page, { mark: 'other', ownBooks: 0, account: 'empty' });
            await login(page);
            await expectDecided(page, TOAST.decided);
            await expect(box(page)).toHaveCount(0);
            await addBook(page);
            await expectStarReaches(page, hub, ADDED, { ...EMPTY, books: [`${ADDED} 手で足した本`] });
        });

        test('印が別・端末に何も無い・アカウントに在る: 聞かずに決まり、アカウントの中身は変わらない', async ({ page }) => {
            const { hub } = await prepare(page, { mark: 'other', ownBooks: 0, account: 'data' });
            const before = snap(hub);
            await login(page);
            await expectDecided(page, TOAST.decided);
            await expect(box(page)).toHaveCount(0);
            expect(contentsOf(hub)).toEqual(before.contents);
            expect(await shownBooks(page)).toEqual(B_BOOKS);
            await expectStarReaches(page, hub, asinOf('B', 2), before.contents);
        });

        for (const [what, row, asin] of [
            ['端末に何も無い', { mark: 'none', account: 'data' }, ADDED],
            ['印が同じ', { mark: 'same', account: 'data' }, asinOf('A')]
        ]) {
            test(`ログインの後にアカウントを読めない (${what}): 保存先を決めず、知らせる。通信が戻った後も何も送らない`, async ({ page }) => {
                const { hub, gate } = await prepare(page, row);
                const before = snap(hub);
                gate.failReads = true;
                await login(page);
                await expectToast(page, TOAST.unreadable);
                await expect(box(page)).toHaveCount(0);
                // 知らせは、設定「アカウント」に居る間は残る。離れると消え、次に開いた画面のボタンに重ならない
                const notice = page.locator('.toast', { hasText: TOAST.unreadable });
                await page.waitForTimeout(7000);
                await expect(notice).toBeVisible();
                await page.locator('#settings-back').click();
                await expect(notice).toHaveCount(0);
                // 知らせが消えた後も、保存先が未設定である事は「同期」で読める
                const sync = page.locator('#settings-master .settings-cat[data-cat="sync-section"]');
                await expect(sync).toContainText('保存先 未設定');
                await sync.click();
                await expect(page.locator('#sync-section')).toContainText('現在、保存先は未設定です。');
                gate.failReads = false;
                await expectNothingSent(page, hub, before, asin);
            });
        }
    });
}
