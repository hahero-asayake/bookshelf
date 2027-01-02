// イシュー#1154: 初めて開いた人のホーム (手順の箱)。設計書24 の N-2・ADR-274。
//  - スマホ: 上の帯が無い・［本を手動で追加］で1冊を登録する画面が直に開く (「PC で取り込んでください」で止まる取り込みの画面を通らない)
//    → 登録して戻ると本が入っている。0冊の本棚からも同じ
//  - 保存先が未設定で、箱が見えない時は「保存先が未設定」の行が1本だけ出る
//  - 「ホーム画面に追加」の案内は iPhone のブラウザだけ (ホーム画面から開いた時・Android・パソコンでは無い)
//  - 箱の字・ボタン・位置と、幅 320・360 で横にはみ出さない事
// スマホ / パソコンは幅ではなく端末で分かれるので、どちらの形も UA で作る (幅だけでは変わらない)。
import { test, expect } from './helpers/test-base.js';
import { waitForAppLoaded } from './helpers/app-misc.js';
import { emulatePhoneCapabilitiesForTest } from './helpers/gate-setup.js';
import { openDrawer, navigateHome } from './helpers/nav.js';
import { openSettingsByClick } from './helpers/settings.js';

const IPHONE_UA = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1';
const ANDROID_UA = 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Mobile Safari/537.36';
const IPHONE = { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, userAgent: IPHONE_UA };
const PC = { viewport: { width: 1280, height: 800 }, isMobile: false, hasTouch: false };

const SP_NOTE = '1冊ずつ登録します。Kindle の本をまとめて取り込む時は、パソコンで開きます。';
const PC_NOTE = 'Kindle から取り込むか、本を手動で追加します。';
const A2HS_NOTE = 'ホーム画面に置く時は、Safari の共有ボタンから「ホーム画面に追加」を選びます。';

const box = (page) => page.locator('#dashboard-welcome');
const addModal = (page) => page.locator('#add-book-modal');
const importModal = (page) => page.locator('#import-modal');
const empty = (page) => page.locator('#bookshelf .bookshelf-empty');
const visibleRows = (page) => page.locator('#app-status-bar .status-row:visible');

/** 初めて開いた人 (蔵書0・保存先を決めていない)。取り込みの画面が一瞬でも開いたら数える */
async function open(page, { iphone = false, standalone = false } = {}) {
    if (iphone) await emulatePhoneCapabilitiesForTest(page);
    if (standalone) await page.addInitScript(() => { Object.defineProperty(navigator, 'standalone', { configurable: true, get: () => true }); });
    await page.goto('index.html');
    await waitForAppLoaded(page, { books: 0 });
    await expect(box(page)).toBeVisible();
    await page.evaluate(() => {
        window.__importOpened = 0;
        const el = document.getElementById('import-modal');
        new MutationObserver(() => { if (el.classList.contains('show')) window.__importOpened++; }).observe(el, { attributes: true, attributeFilter: ['class'] });
    });
}
const importOpened = (page) => page.evaluate(() => window.__importOpened);

/** 上の帯は「保存先が未設定」の1本だけで、［保存先を選ぶ］が押せる */
async function expectOneBand(page) {
    await expect(visibleRows(page)).toHaveCount(1);
    await expect(visibleRows(page)).toHaveAttribute('data-sync-unset', /.*/);
    await expect(visibleRows(page)).toContainText('保存先が未設定のため');
    await expect(visibleRows(page).locator('[data-status-action="open-sync"]')).toBeEnabled();
}
async function openAllShelf(page) {
    const narrow = page.viewportSize().width <= 900;
    if (narrow) await openDrawer(page);
    await page.locator('#sidebar-bookshelf-tree .tree-node[data-bookshelf-id="all"] .bsr-label').click();
    await expect(page.locator('body')).toHaveClass(/app-view-bookshelf/);
    // 引き出しが画面の外へ出切ってから次を触る
    if (narrow) await expect(page.locator('#sidebar-bookshelf-tree')).not.toBeInViewport();
}
/** 開いている登録の画面で1冊を登録して閉じる */
async function register(page, asin, title) {
    await expect(addModal(page)).toHaveClass(/show/);
    await page.locator('#manual-asin').fill(asin);
    await page.locator('#manual-title').fill(title);
    await page.locator('#add-manually').click();
    await expect(page.locator('.toast', { hasText: `「${title}」を追加しました。` })).toBeVisible();
    await page.locator('#add-book-modal-close').click();
    await expect(addModal(page)).not.toHaveClass(/show/);
}

/** 箱の部品の位置 (画面の左端から)。ホームの題の行と比べるために一緒に読む */
const measure = (page) => page.evaluate(() => {
    const r = (e) => { const b = e.getBoundingClientRect(); return { left: b.left, right: b.right, top: b.top, height: b.height }; };
    const all = (s) => [...document.querySelectorAll(`#dashboard-welcome ${s}`)];
    const root = document.getElementById('dashboard-welcome');
    return {
        over: document.documentElement.scrollWidth - window.innerWidth,
        head: r(document.querySelector('.dashboard-toolbar')),
        box: r(root),
        nums: all('.dw-num').map((e) => r(e).left),
        bodies: all('.dw-body').map((e) => r(e).left),
        buttons: all('.dw-actions .btn').map((e) => { const c = getComputedStyle(e); return { ...r(e), look: [c.borderRadius, c.fontSize, c.paddingLeft, c.paddingRight].join(' ') }; }),
        out: all('*').filter((e) => e.getClientRects().length && r(e).right > r(root).right + 0.5).map((e) => e.className || e.tagName),
    };
});
const near = (got, want, what) => expect(Math.abs(got - want), `${what}: ${got} と ${want} の差`).toBeLessThanOrEqual(1);

/** 幅が変わっても同じ所: 箱の左右端＝題の行、丸と字の左端、ボタンの形、横のはみ出し0 */
function expectFrame(m) {
    expect(m.over, '画面の横のはみ出し').toBeLessThanOrEqual(0);
    expect(m.out, '箱の右へはみ出した物').toEqual([]);
    near(m.box.left, m.head.left, '箱の左端とホームの題の行');
    near(m.box.right, m.head.right, '箱の右端とホームの題の行');
    expect(m.nums).toHaveLength(3);
    m.nums.forEach((x) => near(x - m.box.left, 21.8, '丸の左端'));
    m.bodies.forEach((x) => near(x - m.box.left, 60.6, '字の左端'));
    m.buttons.forEach((b) => { near(b.height, 36, 'ボタンの高さ'); expect(b.look).toBe('8px 14px 16px 16px'); });
}
/** 狭い幅: ボタンは字の下の行で、字と左端が揃う */
function expectNarrow(m) {
    expectFrame(m);
    m.buttons.forEach((b) => near(b.left, m.bodies[0], 'ボタンと字の左端'));
}

test.describe('iPhone のブラウザ', () => {
    test.use(IPHONE);

    test('箱の字とボタンはスマホの形で、上の帯は無い。位置は題の行に揃い、320・360・390 で横にはみ出さない', async ({ page }) => {
        await open(page, { iphone: true });
        await expect(page.locator('#mobile-setup-banner')).toHaveCount(0);
        await expect(visibleRows(page)).toHaveCount(0);
        await expect(box(page).locator('.dw-sub')).toHaveText('保存先を決めて、最初の本を入れます。');
        await expect(box(page).locator('.dw-body strong')).toHaveText(['保存先を選ぶ', '本を追加する', '記事を書く']);
        await expect(box(page).locator('.dw-body span')).toHaveText(['本のデータの保存場所（Asayake アカウント／GitHub）', SP_NOTE, '本を1冊入れると、記事を書いて公開できます。']);
        await expect(box(page).locator('.dw-actions .btn')).toHaveText(['保存先を選ぶ', '本を手動で追加']);
        await expect(box(page).locator('[data-dw="manual"]')).toHaveClass(/btn-primary/);
        for (const width of [390, 360, 320]) {
            await page.setViewportSize({ width, height: 844 });
            await test.step(`幅 ${width}`, async () => expectNarrow(await measure(page)));
        }
    });

    test('［本を手動で追加］で登録の画面が直に開き、登録して戻ると本が入っている。取り込みの画面は一度も開かない', async ({ page }) => {
        await open(page, { iphone: true });
        await box(page).locator('[data-dw="manual"]').click();
        await register(page, 'B0BOX11541', '箱から登録した本');
        await expect(box(page)).toHaveCount(0);
        await expect(page.locator('#dashboard-grid')).toContainText('箱から登録した本');
        await expectOneBand(page);
        expect(await importOpened(page), '取り込みの画面が開いた回数').toBe(0);
        await openAllShelf(page);
        await expect(page.locator('#bookshelf > .book-item')).toHaveCount(1);
        await expectOneBand(page);
    });

    test('0冊の本棚も［本を手動で追加］だけで、そこから登録して戻ると本が並ぶ', async ({ page }) => {
        await open(page, { iphone: true });
        await openAllShelf(page);
        await expect(empty(page).locator('.bse-sub')).toHaveText(SP_NOTE);
        await expect(empty(page).locator('.btn')).toHaveText(['本を手動で追加']);
        await expect(empty(page).locator('.btn')).toHaveClass(/btn-primary/);
        await expectOneBand(page);
        await empty(page).locator('.btn').click();
        await register(page, 'B0BOX11542', '本棚から登録した本');
        await expect(page.locator('#bookshelf > .book-item[data-asin="B0BOX11542"]')).toBeVisible();
        expect(await importOpened(page), '取り込みの画面が開いた回数').toBe(0);
    });

    test('箱を × で閉じても、本棚へ移っても、出る帯は1本だけ', async ({ page }) => {
        await open(page, { iphone: true });
        await openAllShelf(page);
        await expectOneBand(page);
        await navigateHome(page);
        await expect(box(page)).toBeVisible();
        await expect(visibleRows(page)).toHaveCount(0);
        await page.locator('#dw-close').click();
        await expect(box(page)).toHaveCount(0);
        await expectOneBand(page);
    });

    test('「ホーム画面に追加」の案内が、箱と設定の「ヘルプ」に出る', async ({ page }) => {
        await open(page, { iphone: true });
        await expect(box(page).locator('.dw-a2hs')).toHaveText(A2HS_NOTE);
        await openSettingsByClick(page, 'guide-section');
        await expect(page.locator('#guide-a2hs')).toBeVisible();
        await expect(page.locator('#guide-a2hs .ui-row-name')).toHaveText('ホーム画面に追加する方法');
    });

    test('設定の「蔵書」の取り込みには、スマホでできる事が書いてあり、取り込みの画面へ入れる', async ({ page }) => {
        await open(page, { iphone: true });
        await openSettingsByClick(page, 'library-section');
        await expect(page.locator('#import-kindle .ui-row-desc')).toHaveText('パソコンで行います。スマホでは、保存した取り込みデータを読み込めます。');
        await expect(page.locator('#add-book-manually .ui-row-desc')).toHaveText('本を1冊ずつ登録します。');
        await page.locator('#import-kindle').click();
        await expect(importModal(page)).toHaveClass(/show/);
        await expect(page.locator('#import-method-data')).toBeVisible();
        await expect(page.locator('#kindle-paste-input')).toBeVisible(); // 初めから開いている (#1180)
    });

    test('ホーム画面から開いた時は「ホーム画面に追加」の案内が無い', async ({ page }) => {
        await open(page, { iphone: true, standalone: true });
        await expect(box(page).locator('[data-dw="manual"]')).toBeVisible();
        await expectNoA2hs(page);
    });
});

async function expectNoA2hs(page) {
    await expect(page.locator('.dw-a2hs')).toHaveCount(0);
    await openSettingsByClick(page, 'guide-section');
    await expect(page.locator('#guide-link-writing')).toBeVisible();
    await expect(page.locator('#guide-a2hs')).toHaveCount(0);
}

// 下の2つは UA と幅で形を作るので、iPhone 相当の webkit では流さない (フォルダを選べるブラウザの形も見るため)
test.describe('Android', () => {
    test.use({ ...IPHONE, userAgent: ANDROID_UA });
    test.skip(({ browserName }) => browserName !== 'chromium', 'Android のブラウザは chromium で見る');

    test('ボタンはスマホの形で、「ホーム画面に追加」の案内と上の帯は無い', async ({ page }) => {
        await open(page);
        await expect(page.locator('#mobile-setup-banner')).toHaveCount(0);
        await expect(box(page).locator('.dw-actions .btn')).toHaveText(['保存先を選ぶ', '本を手動で追加']);
        await expectNoA2hs(page);
    });
});

test.describe('パソコン', () => {
    test.use(PC);
    test.skip(({ browserName }) => browserName !== 'chromium', 'パソコンの形は chromium で見る');

    test('箱の2つのボタンが、取り込みの画面と登録の画面をそれぞれ開く。「ホーム画面に追加」の案内は無い', async ({ page }) => {
        await open(page);
        await expect(box(page).locator('.dw-body strong')).toHaveText(['保存先を選ぶ', '本を取り込む', '記事を書く']);
        await expect(box(page).locator('.dw-body span')).toHaveText(['本のデータの保存場所（Asayake アカウント／この端末のフォルダ／GitHub）', PC_NOTE, '本を1冊入れると、記事を書いて公開できます。']);
        await expect(box(page).locator('.dw-actions .btn')).toHaveText(['保存先を選ぶ', '本を取り込む', '本を手動で追加']);
        await box(page).locator('[data-dw="import"]').click();
        await expect(importModal(page)).toHaveClass(/show/);
        await expect(page.locator('#import-lane-pc')).toBeVisible();
        await page.keyboard.press('Escape');
        await expect(importModal(page)).not.toHaveClass(/show/);
        await box(page).locator('[data-dw="manual"]').click();
        await expect(addModal(page)).toHaveClass(/show/);
        await expect(importModal(page)).not.toHaveClass(/show/);
        await page.keyboard.press('Escape');
        await expect(addModal(page)).not.toHaveClass(/show/);
        await expectNoA2hs(page);
    });

    test('0冊の本棚は［本を取り込む］と［本を手動で追加］の2つのまま', async ({ page }) => {
        await open(page);
        await openAllShelf(page);
        await expect(empty(page).locator('.bse-sub')).toHaveText(PC_NOTE);
        await expect(empty(page).locator('.btn')).toHaveText(['本を取り込む', '本を手動で追加']);
        await expectOneBand(page);
    });

    test('1280 はボタンが右端に並び、狭い幅 (390・360・320) では字の下に並ぶ。横にはみ出さない', async ({ page }) => {
        await open(page);
        await test.step('幅 1280', async () => {
            const m = await measure(page);
            expectFrame(m);
            const [sync, imp, manual] = m.buttons;
            near(m.box.right - sync.right, 21.8, '手順1のボタンの右端');
            near(m.box.right - manual.right, 21.8, '手順2のボタンの右端');
            near(manual.left - imp.right, 8, '2つのボタンの間');
            near(manual.top, imp.top, '2つのボタンの高さの位置');
        });
        for (const width of [390, 360, 320]) {
            await page.setViewportSize({ width, height: 844 });
            await test.step(`幅 ${width}`, async () => {
                const m = await measure(page);
                expect(m.over, '画面の横のはみ出し').toBeLessThanOrEqual(0);
                expect(m.out, '箱の右へはみ出した物').toEqual([]);
                const narrow = m.buttons.map((b) => b.left);
                near(narrow[0], m.bodies[0], '手順1のボタンと字の左端');
                near(narrow[1], m.bodies[0], '手順2のボタンと字の左端');
            });
        }
    });
});
