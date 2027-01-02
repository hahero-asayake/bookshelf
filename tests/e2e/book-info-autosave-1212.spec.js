// イシュー#1212: 本の情報の編集 (タイトル・著者・購入日) は、欄を離れた時に保存する。どの離れ方でも、直した分が知らせなしに消えない。
//   【離れ方】3つの欄 ×「←」・×・Esc・別の本・「戻る」・読み直し・［編集を終える］× 幅390／1280
//   【触っただけ】何も書かない・購入日の時刻もそのまま・知らせ無し／【空】前の値へ戻して理由を出す
//   【状態】保存先へ送り終わってから「保存済み」。送れない時・止まっている時は、字とボタンを最後に直した欄の下に1つだけ
//   【2台】別のファイルの項目 (★・ひとこと) は両方残る。同じファイルの項目 (著者) は食い違いの箱が出て、打った字が残る
import { test, expect } from './helpers/test-base.js';
import { readFileSync } from 'node:fs';
import { openCommandPalette } from './helpers/nav.js';
import { bootAppForTest } from './helpers/gate-setup.js';
import { createHubStateForTest, seedHubDataForTest, seedHubLoginForTest, mockHubForTest, waitForHubStartupForTest } from './helpers/gate-hub.js';
import { prepareOtherDeviceForTest, closeOtherDeviceForTest } from './helpers/gate-device.js';

const USERDATA = readFileSync(new URL('../fixtures/fixture-userdata.json', import.meta.url), 'utf-8');
const LIBRARY = readFileSync(new URL('../fixtures/fixture-library.json', import.meta.url), 'utf-8');
const ASIN = 'B000000002'; const OTHER = 'B000000003';
const LIB_FILE = 'private/library.json'; const NOTES_FILE = 'private/notes.json';
const NETWORK = '保存できませんでした。通信を確かめてください。';
const SLOW = { timeout: 20_000 };

const FIELDS = {
    タイトル: { sel: '.edit-title', val: '直した題', key: 'title' },
    著者: { sel: '.edit-authors', val: '直した著者', key: 'authors' },
    購入日: { sel: '.edit-acquired-time', val: '2023-11-20', key: 'date' },
};
const pane = (p) => p.locator('#book-detail-pane');
const field = (p, name) => pane(p).locator(FIELDS[name].sel);
const row = (p, name) => pane(p).locator('.edit-field', { has: p.locator(FIELDS[name].sel) });
const state = (p, name) => row(p, name).locator('.bd-info-state');
const fail = (p, name) => row(p, name).locator('.bd-info-fail');
const reason = (p, name) => row(p, name).locator('[role="alert"]');
const endBtn = (p) => p.locator('#app-detail .cancel-edit-btn');
const ready = (p) => p.waitForFunction(() => window.bookshelf && window.bookshelf.userData && (window.bookshelf.books || []).length > 0);
const bookOf = (p) => p.evaluate((a) => { const b = window.bookshelf.books.find((x) => x.asin === a); return { ...b, date: window.bookshelf.bookManager.acquiredTimeToDateInput(b.acquiredTime) }; }, ASIN);
/** 欄を直し、欄を離れずに置く */
async function type(p, name, val = FIELDS[name].val) { await field(p, name).click(); await field(p, name).fill(val); }

// ===== 保存先は端末だけ =====
async function openEdit(page) {
    await page.addInitScript(([u, l]) => {
        if (sessionStorage.getItem('seeded')) return;
        sessionStorage.setItem('seeded', '1');
        localStorage.setItem('virtualBookshelf_userData', u); localStorage.setItem('virtualBookshelf_library', l);
        localStorage.setItem('bookshelf_sync', JSON.stringify({ method: 'local' }));
    }, [USERDATA, LIBRARY]);
    await page.goto('index.html');
    await ready(page);
    await page.evaluate(() => window.bookshelf.switchBookshelf('all'));
    await page.locator(`#bookshelf .book-item[data-asin="${ASIN}"]`).first().click();
    await page.locator('#app-detail .edit-mode-btn').click();
    await expect(pane(page).locator('.bd.editing')).toBeVisible();
}

const closed = (p) => expect(p.locator('body')).not.toHaveClass(/book-detail-pinned/);
const WAYS = {
    '←': { btn: '#mobile-detail-back', at: 390, go: (p) => p.locator('#mobile-detail-back').click(), after: closed },
    '×': { btn: '#book-detail-pc-close', at: 1280, go: (p) => p.locator('#book-detail-pc-close').click(), after: closed },
    Esc: { go: (p) => p.keyboard.press('Escape'), after: (p, w) => (w === 390 ? expect(endBtn(p)).toBeVisible() : closed(p)) }, // 幅390では Esc で詳細を閉じない
    別の本: {
        go: async (p, w) => {
            if (w === 1280) return p.locator(`#bookshelf .book-item[data-asin="${OTHER}"]`).first().click({ delay: 150 }); // 押している間に一覧が描き直されても、1回で移る
            await openCommandPalette(p);
            await p.fill('#command-palette input', 'フィクスチャの本 3');
            await expect(p.locator('#command-palette')).toContainText('フィクスチャの本 3');
            return p.keyboard.press('Enter');
        },
        after: (p) => expect(pane(p).locator('.bd-title')).toHaveText('フィクスチャの本 3'),
    },
    戻る: { go: (p) => p.goBack(), after: closed },
    読み直し: { go: (p) => p.reload(), after: ready },
    編集を終える: { go: (p) => endBtn(p).click(), after: async (p) => { await expect(p.locator('#app-detail .edit-mode-btn')).toBeVisible(); await expect(pane(p).locator('.edit-field')).toHaveCount(0); } },
};

for (const [w, h] of [[390, 844], [1280, 800]]) test.describe(`本の情報の編集・幅${w}`, () => {
    test.use({ viewport: { width: w, height: h }, timezoneId: 'Asia/Tokyo' });

    for (const name of Object.keys(FIELDS)) for (const [way, { btn, at, go, after }] of Object.entries(WAYS)) test(`【離れ方】${name}を直して${way}`, async ({ page }) => {
        await openEdit(page);
        if (btn && at !== w) { await expect(page.locator(btn), 'この幅にボタンが無い').toBeHidden(); return; }
        const before = await bookOf(page);
        await type(page, name);
        await go(page, w);
        await after(page, w);
        await expect(page.locator('.toast')).toHaveCount(0);
        await page.reload();
        await ready(page);
        const now = await bookOf(page);
        const { key, val } = FIELDS[name];
        expect(now[key]).toBe(val);
        for (const k of ['title', 'authors', 'acquiredTime']) if (k !== key && !(k === 'acquiredTime' && key === 'date')) expect(now[k], `${k} は変わらない`).toBe(before[k]);
    });

    test('【触っただけ】どの欄も書かない。知らせも出ない', async ({ page }) => {
        await openEdit(page);
        const before = await bookOf(page);
        await page.evaluate(() => {
            const app = window.bookshelf; window.__saves = [];
            const real = app.saveUserData; app.saveUserData = function (...a) { window.__saves.push('user'); return real.apply(this, a); };
            const lib = app.bookManager.saveLibrary; app.bookManager.saveLibrary = function (...a) { window.__saves.push('library'); return lib.apply(this, a); };
        });
        for (const name of ['タイトル', '著者', '購入日', 'タイトル']) { await field(page, name).click(); await expect(field(page, name)).toBeFocused(); }
        await page.keyboard.press('Enter');
        await endBtn(page).click();
        await expect(page.locator('#app-detail .edit-mode-btn')).toBeVisible();
        expect(await page.evaluate(() => window.__saves)).toEqual([]);
        expect(await bookOf(page)).toEqual(before);
        await expect(page.locator('.toast')).toHaveCount(0);
    });

    test('次の欄へ移ると保存する。フォーカスは次の欄に在り、上の題も変わる。Enter でも保存する', async ({ page }) => {
        await openEdit(page);
        await expect(state(page, 'タイトル'), '開いた時は何も出さない').toHaveText('');
        await type(page, 'タイトル');
        await field(page, '著者').click();
        await expect(field(page, '著者')).toBeFocused();
        await expect(state(page, 'タイトル')).toHaveText('保存済み');
        await expect(state(page, '著者')).toHaveText('');
        await expect(pane(page).locator('.bd-title')).toHaveText('直した題');
        await field(page, '著者').fill('直した著者');
        await page.keyboard.press('Enter');
        await expect(state(page, '著者')).toHaveText('保存済み');
        await expect(field(page, '著者')).toBeFocused();
        await expect(pane(page).locator('.bd-author')).toHaveText('直した著者');
        await endBtn(page).click();
        await page.locator('#app-detail .edit-mode-btn').click();
        await expect(state(page, 'タイトル'), '開き直した時は出さない').toHaveText('');
    });

    test('【空】タイトルと購入日は前の値へ戻して理由を出す。著者は「著者未設定」。購入日を元の日へ戻すと元の時刻も戻る', async ({ page }) => {
        await openEdit(page);
        const before = await bookOf(page);
        await type(page, 'タイトル', '  ');
        await type(page, '購入日', '');
        await expect(field(page, 'タイトル')).toHaveValue(before.title);
        await expect(reason(page, 'タイトル')).toHaveText('タイトルを入力してください。');
        await expect(field(page, 'タイトル')).toHaveAttribute('aria-invalid', 'true');
        await type(page, '著者', '');
        await expect(field(page, '購入日')).toHaveValue(before.date);
        await expect(reason(page, '購入日')).toHaveText('日付を入力してください。');
        await field(page, 'タイトル').click();
        await expect(field(page, '著者')).toHaveValue('著者未設定');
        await expect(reason(page, '著者')).toBeHidden();
        expect(await bookOf(page)).toEqual({ ...before, authors: '著者未設定' });
        await field(page, 'タイトル').fill('打ち直した');
        await expect(reason(page, 'タイトル'), '打ち直すと消える').toBeHidden();
        await type(page, '購入日');
        await page.keyboard.press('Enter');
        expect((await bookOf(page)).date).toBe('2023-11-20');
        await type(page, '購入日', before.date);
        await page.keyboard.press('Enter');
        expect((await bookOf(page)).acquiredTime).toBe(before.acquiredTime);
        expect(await page.evaluate(() => JSON.parse(localStorage.getItem('virtualBookshelf_library')).books.length)).toBeGreaterThan(0);
    });
});

// ===== 保存先は模擬のハブ =====
/** 詳細を編集の形で開いた所まで。net = まとめ保存への通信のつまみ */
async function openHub(page) {
    const hub = createHubStateForTest();
    seedHubDataForTest(hub, { exportDate: '2026-11-01T00:00:00.000Z' });
    await page.addInitScript(() => localStorage.setItem('bookshelf.flag.syncRetryDelaysMs', '[200,60000]')); // 1回だけ自動で送り直し、その後は止まったまま
    await seedHubLoginForTest(page, hub, { method: 'hub', library: false });
    await mockHubForTest(page, hub);
    const net = { failWrite: false, hold: null, writes: 0 };
    await page.route('https://mockhub.test/**', async (route) => {
        if (route.request().method() !== 'GET' && /\/data\b/.test(route.request().url())) {
            net.writes += 1;
            if (net.hold) await net.hold;
            if (net.failWrite) return route.abort();
        }
        return route.fallback();
    });
    await bootAppForTest(page);
    await waitForHubStartupForTest(page);
    await showEdit(page);
    return { hub, net };
}
async function showEdit(page) {
    await page.evaluate((a) => { location.hash = `#book/${a}`; }, ASIN);
    await page.locator('#app-detail .edit-mode-btn').click();
    await expect(field(page, 'タイトル')).toBeVisible();
}
const sent = (hub) => JSON.parse(hub.files.get(LIB_FILE).content).books.find((b) => b.asin === ASIN);
const noteOf = (hub) => JSON.parse(hub.files.get(NOTES_FILE).content).notes[ASIN] || {};
function holdWrites(net) { let release; net.hold = new Promise((r) => { release = r; }); return () => { net.hold = null; release(); }; }
const rate = (p, n) => pane(p).locator(`.star-rating .star[data-rating="${n}"]`).first().click();
const memo = (p) => pane(p).locator('.note-textarea');
const conflict = (p) => p.locator('#sync-conflict-dialog');

test.describe('本の情報の編集・保存先の状態', () => {
    test.use({ viewport: { width: 1280, height: 800 }, timezoneId: 'Asia/Tokyo' });

    test('【状態】送り終わるまで「保存中」、送り終わると「保存済み」が残る', async ({ page }) => {
        const { hub, net } = await openHub(page);
        const was = sent(hub).title;
        const release = holdWrites(net);
        const writes = net.writes;
        await type(page, 'タイトル');
        await field(page, '著者').click();
        await expect(state(page, 'タイトル')).toHaveText('保存中');
        await expect.poll(() => net.writes).toBeGreaterThan(writes);
        await expect(state(page, 'タイトル')).toHaveText('保存中');
        expect(sent(hub).title).toBe(was);
        release();
        await expect(state(page, 'タイトル')).toHaveText('保存済み');
        expect(sent(hub).title).toBe('直した題');
        await rate(page, 1); // 届いた後は、ほかの保存が走っても変わらない
        await expect(state(page, 'タイトル')).toHaveText('保存済み');
    });

    test('【状態】欄を離れてから続けて★とひとことを直しても、「保存済み」は題が届いてから出る', async ({ page }) => {
        const { hub, net } = await openHub(page);
        await page.exposeFunction('titleInStore', () => sent(hub).title);
        await page.evaluate(() => { // 「保存済み」が出た瞬間に、保存先に在る題を控える
            window.__atShown = null;
            new MutationObserver(() => { const el = document.querySelector('[data-info-field="title"] .bd-info-state'); if (el && el.textContent === '保存済み' && !window.__atShown) window.__atShown = window.titleInStore(); }).observe(document.body, { childList: true, subtree: true, characterData: true });
        });
        const release = holdWrites(net);
        const writes = net.writes;
        await rate(page, 4); // 題より前の保存を先に送り始める
        await expect.poll(() => net.writes).toBeGreaterThan(writes);
        await type(page, 'タイトル');
        await field(page, '著者').click();
        await rate(page, 2);
        await memo(page).fill('続けて書いたひとこと');
        await page.waitForTimeout(500);
        await expect(state(page, 'タイトル')).toHaveText('保存中');
        release();
        await expect(state(page, 'タイトル')).toHaveText('保存済み', SLOW);
        expect(sent(hub).title).toBe('直した題');
        expect(await page.evaluate(() => window.__atShown), '1回目 (★だけ) が届いた時には出さない').toBe('直した題');
        await expect.poll(() => noteOf(hub), SLOW).toMatchObject({ rating: 2, memo: '続けて書いたひとこと' });
    });

    test('【電波なし】長い字とボタンは最後に直した欄の下に1つ。ほかは「未保存」。押すと届く', async ({ page }) => {
        const { hub, net } = await openHub(page);
        net.failWrite = true;
        await type(page, 'タイトル');
        await type(page, '著者');
        await field(page, '購入日').click();
        await expect(fail(page, '著者')).toContainText(NETWORK, SLOW);
        await expect(state(page, 'タイトル')).toHaveText('未保存');
        await expect(state(page, '著者')).toHaveText('未保存');
        await expect(state(page, '購入日')).toHaveText('');
        await expect(pane(page).locator('.bd-info-fail:not(:empty)')).toHaveCount(1);
        net.failWrite = false;
        await fail(page, '著者').getByRole('button', { name: 'もう一度保存' }).click();
        for (const name of ['タイトル', '著者']) await expect(state(page, name)).toHaveText('保存済み', SLOW);
        await expect(pane(page).locator('.bd-info-fail:not(:empty)')).toHaveCount(0);
        expect(sent(hub)).toMatchObject({ title: '直した題', authors: '直した著者' });
    });

    test('【電波なし】直してすぐ読み直しても、この端末に残り、つながると届く', async ({ page }) => {
        const { hub, net } = await openHub(page);
        net.failWrite = true;
        page.on('dialog', (d) => d.accept().catch(() => {}));
        await type(page, 'タイトル');
        await page.reload();
        await waitForHubStartupForTest(page);
        expect((await bookOf(page)).title).toBe('直した題');
        net.failWrite = false;
        await page.reload();
        await expect.poll(() => sent(hub).title, SLOW).toBe('直した題');
    });

    test('【保存先が替わったページ】端末にも保存先にも書かない。知らせと「未保存」が出る (#1166)', async ({ page }) => {
        const { hub } = await openHub(page);
        const was = sent(hub).title;
        const lib = () => page.evaluate(() => localStorage.getItem('virtualBookshelf_library'));
        const before = await lib();
        await page.evaluate(() => { const c = JSON.parse(localStorage.getItem('bookshelf_sync')); c.hub.uid = 'uid-b'; localStorage.setItem('bookshelf_sync', JSON.stringify(c)); });
        await type(page, 'タイトル');
        await field(page, '著者').click();
        await expect(state(page, 'タイトル')).toHaveText('未保存');
        await expect(fail(page, 'タイトル')).toHaveText('保存できませんでした。');
        await expect(page.locator('.toast').filter({ hasText: '読み直す' })).toBeVisible();
        await page.waitForTimeout(1500);
        expect(await lib()).toBe(before);
        expect(sent(hub).title).toBe(was);
        await expect(field(page, 'タイトル')).toHaveValue('直した題');
    });

    /** 相手の端末が本の1か所を直し、保存先へ届いた所まで */
    async function other(page, hub, change, arrived) {
        const p = await prepareOtherDeviceForTest(page, hub);
        await bootAppForTest(p);
        await waitForHubStartupForTest(p);
        await showEdit(p);
        await change(p);
        await expect.poll(arrived, SLOW).toBe(true);
        await closeOtherDeviceForTest(p);
    }

    for (const [what, change, want] of [
        ['★', (p) => rate(p, 4), { rating: 4 }],
        ['ひとこと', (p) => memo(p).fill('相手のひとこと'), { memo: '相手のひとこと' }],
    ]) test(`【2台】この端末がタイトル・相手が${what}: 両方残り、箱は出ない`, async ({ page }) => {
        const { hub } = await openHub(page);
        await type(page, '著者', '形をそろえる'); // アプリが書いた形にそろえる (見本の形のままだと、見たい所の手前で食い違う)
        await page.keyboard.press('Enter');
        await expect(state(page, '著者')).toHaveText('保存済み', SLOW);
        await other(page, hub, change, () => Object.entries(want).every(([k, v]) => noteOf(hub)[k] === v));
        await type(page, 'タイトル');
        await field(page, '著者').click();
        await expect(state(page, 'タイトル')).toHaveText('保存済み', SLOW);
        expect(sent(hub).title).toBe('直した題');
        expect(noteOf(hub)).toMatchObject(want);
        await expect(conflict(page)).toHaveCount(0);
    });

    test('【2台】この端末がタイトル・相手が著者: 食い違いの箱が出て、どちらも黙って消えない', async ({ page }) => {
        const { hub } = await openHub(page);
        await type(page, '購入日'); // 形をそろえる
        await page.keyboard.press('Enter');
        await expect(state(page, '購入日')).toHaveText('保存済み', SLOW);
        await other(page, hub, async (p) => { await type(p, '著者', '相手の著者'); await p.keyboard.press('Enter'); }, () => sent(hub).authors === '相手の著者');
        await type(page, 'タイトル');
        await field(page, '著者').click();
        await expect(conflict(page)).toBeVisible(SLOW);
        expect(sent(hub).authors).toBe('相手の著者');
        await page.keyboard.press('Escape'); // 選ばずに閉じる
        await expect(state(page, 'タイトル')).toHaveText('未保存');
        await expect(fail(page, 'タイトル').getByRole('button', { name: '使用するデータを選択' })).toBeVisible();
        await expect(field(page, 'タイトル')).toHaveValue('直した題');
        expect((await bookOf(page)).title).toBe('直した題');
        expect(await page.evaluate((a) => JSON.parse(localStorage.getItem('virtualBookshelf_library')).books.find((b) => b.asin === a).title, ASIN)).toBe('直した題');
    });
});
