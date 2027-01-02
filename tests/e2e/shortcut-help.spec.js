// キーの一覧: どの画面でも「?」か Mod+/ を押している間だけ一覧 (#shortcut-peek) が出て、離すと消える。その画面のキーが出る。
// 押し続けのくり返し (repeat) で点滅しない。短い押しは出しっぱなし (もう一度押す・Esc で消す)。文字の欄で打っている時は「?」では出ない。
// キーボードの無い時は ⌘K のコマンドから #shortcut-help-modal を開く (✕・枠外で閉じる)。
//
// - 幅と入力の形は PC (1280×800・マウス)。webkit の project は iPhone 相当なので、webkit の時だけ UA を Mac の Safari・
//   navigator.platform を MacIntel にする (Mod は ⌘＝Meta で押す)。chromium は Ctrl。
// - 期待する行の id はこの spec に手で並べる (js/ui/shortcuts.js の表から期待値を作らない＝同語反復にしない)。
// - 文字の欄にいる画面 (長文メモ・記事エディタ・⌘K) は Mod+/、ほかは「?」で開く。
import { test as base, expect } from './helpers/test-base.js';
import { mockSyncReady, stubScheduleSync } from './helpers/sync.js';
import { focusDesc, tabTo, expectFocusIn } from './helpers/keys.js';
import { openSettingsByClick } from './helpers/settings.js';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { enterArtEdit } from './helpers/art-editor.js';

const MAC_SAFARI = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Safari/605.1.15';
const test = base.extend({
    userAgent: async ({ userAgent, browserName }, use) => { await use(browserName === 'webkit' ? MAC_SAFARI : userAgent); },
});
test.use({ viewport: { width: 1280, height: 800 }, isMobile: false, hasTouch: false, deviceScaleFactor: 1 });

const here = dirname(fileURLToPath(import.meta.url));
const fixtureUserData = readFileSync(join(here, '../fixtures/fixture-userdata.json'), 'utf-8');
const fixtureLibrary = readFileSync(join(here, '../fixtures/fixture-library.json'), 'utf-8');

// menu.* はメニュー (role=menu) の中のキー＝どの画面でもの群に出る (#935)
const GLOBAL_IDS = ['palette.toggle', 'help.open', 'surface.close', 'menu.move', 'menu.ends', 'menu.leave'];

async function boot(page, browserName) {
    if (browserName === 'webkit') {
        await page.addInitScript(() => { Object.defineProperty(Navigator.prototype, 'platform', { get: () => 'MacIntel', configurable: true }); });
    }
    await page.addInitScript(([userData, library]) => {
        localStorage.setItem('virtualBookshelf_userData', userData);
        localStorage.setItem('virtualBookshelf_library', library);
        localStorage.setItem('bookshelf_sync', JSON.stringify({
            method: 'local',
            hub: { key: 'hk_test', apiBase: 'https://mockhub.test', email: 'test@example.com', plan: 'free', username: 'tester' },
        }));
    }, [fixtureUserData, fixtureLibrary]);
    await page.route('https://mockhub.test/**', (route) => route.fulfill({ status: 404, json: {} }));
    await page.goto('index.html');
    await expect.poll(() => page.evaluate(() => !!(window.bookshelf && window.bookshelf.userData))).toBe(true);
    await page.evaluate(([library, notes]) => {
        const mem = new Map();
        mem.set('private/library.json', library);
        mem.set('private/notes.json', { notes });
        window.__kbMem = mem;
        const adapter = window.bookshelf.storage.adapter;
        adapter.readJSON = async (path) => (mem.has(path) ? JSON.parse(JSON.stringify(mem.get(path))) : null);
        adapter.writeJSON = async (path, data) => { mem.set(path, JSON.parse(JSON.stringify(data))); };
        adapter.readText = async (path) => (mem.has(path) ? mem.get(path) : null);
        adapter.writeText = async (path, text) => { mem.set(path, text); };
        window.bookshelf.flushSync = async () => {};
    }, [JSON.parse(fixtureLibrary), JSON.parse(fixtureUserData).notes]);
    await mockSyncReady(page, true);
    await stubScheduleSync(page);
    return browserName === 'webkit' ? 'Meta' : 'Control';
}

const modal = (page) => page.locator('#shortcut-help-modal');
const peek = (page) => page.locator('#shortcut-peek');
const ids = (page, group, root = '#shortcut-peek') => page.locator(`${root} [data-shortcut-group="${group}"] [data-shortcut-id]`)
    .evaluateAll((els) => els.map((e) => e.dataset.shortcutId));

// 設定を開き、フォーカスが設定の面の中へ入るまで待つ。面の印 (show) は開く処理の中ですぐ付くが、面の中へ
// フォーカスを入れるのは次の tick (js/overlay-manager.js の _focusInto)。show だけを待ってキーを押す・フォーカスの
// 在りかを控えると、その後でフォーカスが動く (#938)
async function openSettingsFocused(page) {
    await openSettingsByClick(page);
    await expect(page.locator('#settings-modal')).toHaveClass(/show/);
    await expectFocusIn(page, '#settings-modal', '設定の面の中');
    await page.evaluate(() => { if (document.activeElement && document.activeElement.matches('input,textarea,select')) document.activeElement.blur(); });
}

// 押す→この画面の行・どの画面でもの行を見る→押し続け (repeat) でも出たまま→離すと消える・フォーカスは動かない
async function expectHelp(page, key, screenIds, label) {
    const before = await focusDesc(page);
    const keys = key === '?' ? ['?'] : key.split('+');
    for (const k of keys) await page.keyboard.down(k);
    await expect(peek(page), `${label}: ${key} を押している間に一覧が出ない`).toBeVisible();
    const local = await ids(page, 'screen');
    for (const id of screenIds) expect(local, `${label}: この画面の群に ${id} が無い`).toContain(id);
    const global = await ids(page, 'global');
    for (const id of GLOBAL_IDS) expect(global, `${label}: どの画面でもの群に ${id} が無い`).toContain(id);
    // 押し続けのくり返し (repeat) で点滅しない
    const last = keys[keys.length - 1];
    for (let i = 0; i < 3; i++) {
        await page.keyboard.down(last);
        await expect(peek(page), `${label}: 押し続けで一覧が消えた`).toBeVisible();
    }
    expect(await focusDesc(page), `${label}: 押している間にフォーカスが動いた`).toBe(before);
    await page.waitForTimeout(450); // 短い押し (出しっぱなし) にならない長さ
    for (const k of [...keys].reverse()) await page.keyboard.up(k);
    await expect(peek(page), `${label}: 離しても一覧が消えない`).toBeHidden();
    await expect(modal(page)).not.toHaveClass(/show/);
    expect(await focusDesc(page), `${label}: 離した後にフォーカスが元と違う`).toBe(before);
}

async function openShelf(page) {
    const shelf = await page.evaluate(() => window.bookshelf.userData.bookshelves.find((b) => !b.isSpecial && b.id !== 'all').name);
    await page.keyboard.press(page.__mod + '+k');
    await expect(page.locator('#cmdk-input')).toBeFocused();
    await page.keyboard.type(shelf);
    await expect(page.locator('#cmdk-results .cmdk-item').first()).toContainText(shelf);
    await page.keyboard.press('Enter');
    await expect(page.locator('body')).toHaveClass(/app-view-bookshelf/);
    await expectFocusIn(page, '#bookshelf .book-item', '本の一覧の本');
}

test('8つの画面で押している間だけ一覧が出て、その画面のキーが出る・離すと消える', async ({ page, browserName }) => {
    test.setTimeout(120_000);
    const mod = await boot(page, browserName);
    page.__mod = mod;

    // ホーム
    await expectHelp(page, '?', ['card.open', 'widget.move'], 'ホーム');

    // 本の一覧
    await openShelf(page);
    await expectHelp(page, '?', ['list.move', 'list.ends', 'list.open', 'list.space'], '本の一覧');

    // 本の詳細 (一覧の本で Enter)
    await page.keyboard.press('Enter');
    await expect(page.locator('body')).toHaveClass(/book-detail-pinned/);
    await expectFocusIn(page, '#app-detail', '本の詳細');
    await expectHelp(page, '?', ['rating.step', 'rating.ends', 'detail.readDate'], '本の詳細');

    // 長文メモ (本文は文字の欄＝Mod+/)
    await tabTo(page, '#app-detail .memo-file-btn', { max: 8, label: '詳細の「長文メモ」' });
    await page.keyboard.press('Enter');
    await expect(page.locator('#book-memo-modal')).toBeVisible();
    await expectFocusIn(page, '#book-memo-modal .CodeMirror', '長文メモの本文');
    await expectHelp(page, `${mod}+/`, ['md.bold', 'md.italic', 'md.ul'], '読書ノート');
    await page.keyboard.press('Escape');
    await expect(page.locator('#book-memo-modal')).toBeHidden();

    // ⌘K (検索欄は文字の欄＝Mod+/)
    await page.keyboard.press(mod + '+k');
    await expect(page.locator('#cmdk-input')).toBeFocused();
    await expectHelp(page, `${mod}+/`, ['palette.move', 'palette.run'], '⌘K');
    await page.keyboard.press('Escape');
    await expect(page.locator('#command-palette')).toBeHidden();

    // 設定
    await openSettingsFocused(page);
    await expectHelp(page, '?', ['settings.username'], '設定');
});

test('公開と記事エディタで開く (記事エディタはキャンバスの外=Mod+/、題の欄で「?」は字が入る)', async ({ page, browserName }) => {
    test.setTimeout(120_000);
    const mod = await boot(page, browserName);
    await page.evaluate(async () => {
        const all = window.bookshelf.userData.bookshelves.find((b) => b.id === 'all' || b.isSpecial);
        await window.bookshelf.publishArticleStore.create({
            title: 'キーの一覧の記事', sourceShelfId: all ? (all.internalId || all.id) : 'fixall001',
            blocks: [{ type: 'text', markdown: '本文' }],
        });
    });
    await tabTo(page, '#sidebar-publish', { max: 20, exact: true, label: '左ナビの「記事エディタ」' });
    await page.keyboard.press('Enter');
    await expect(page.locator('#publish-pages-modal')).toHaveClass(/show/);
    await expect(page.locator('#art-list .pp-card').first()).toBeVisible();
    await expectFocusIn(page, '#art-list .pp-card', '記事の一覧の最初の行');
    await expectHelp(page, '?', [], '記事エディタ'); // この画面だけのキーは無い＝どの画面でもの群だけ

    await page.keyboard.press('Enter');
    await enterArtEdit(page);
    // #1065: 開いたらすぐ書ける。フォーカスはエディタの中に入っている (背後の一覧や BODY に残らない)
    await expectFocusIn(page, '#art-edit-view', 'エディタの中');
    await expectHelp(page, `${mod}+/`, ['art.blockMove', 'art.itemMove', 'art.tagAdd'], '記事エディタ');

    // 題の欄で「?」は字が入り、一覧は開かない
    // 記事の中の題 (キャンバスの h1。押すと入力欄になる)
    const title = page.frameLocator('#art-canvas-frame').locator('input.art-cv-title');
    await page.frameLocator('#art-canvas-frame').locator('.article > h1').first().click();
    await expect(title).toBeFocused();
    await page.keyboard.press('End');
    await page.keyboard.type('?');
    await expect(title).toHaveValue(/\?$/);
    await expect(peek(page)).toBeHidden();
});

test('入力中は「?」で開かない: ⌘K の検索欄・長文メモの本文・設定の文字の欄・変換中', async ({ page, browserName }) => {
    test.setTimeout(90_000);
    const mod = await boot(page, browserName);

    // ⌘K の検索欄
    await page.keyboard.press(mod + '+k');
    await expect(page.locator('#cmdk-input')).toBeFocused();
    await page.keyboard.type('?');
    await expect(page.locator('#cmdk-input')).toHaveValue('?');
    await expect(peek(page)).toBeHidden();
    await page.keyboard.press('Escape');
    await expect(page.locator('#command-palette')).toBeHidden();

    // 長文メモの本文
    const asin = await page.evaluate(() => window.bookshelf.books[0].asin);
    await page.evaluate((a) => window.bookshelf.openOrCreateBookMemo(a), asin);
    await expect(page.locator('#book-memo-modal')).toBeVisible();
    await expectFocusIn(page, '#book-memo-modal .CodeMirror', '長文メモの本文');
    await page.keyboard.type('q?');
    await expect.poll(() => page.evaluate(() => document.querySelector('#book-memo-modal .CodeMirror').CodeMirror.getValue())).toContain('q?');
    await expect(peek(page)).toBeHidden();
    await page.keyboard.press('Escape');
    await expect(page.locator('#book-memo-modal')).toBeHidden();

    // 設定の文字の欄
    await openSettingsByClick(page, 'account-section');
    await expect(page.locator('#settings-modal')).toHaveClass(/show/);
    await page.locator('#account-username-edit').click(); // ユーザー名の欄は［変更］で開く (イシュー#1113)
    // 設定の中で今見えている文字の欄を1つ選ぶ (どれでもよい)
    await expect.poll(() => page.evaluate(() => {
        const el = [...document.querySelectorAll('#settings-modal input, #settings-modal textarea')]
            .find((i) => /^(text|search|url|email|)$/.test(i.type === 'textarea' ? '' : (i.getAttribute('type') || '')) && i.getClientRects().length > 0 && !i.disabled && !i.readOnly);
        if (el) el.setAttribute('data-sh-field', '1');
        return !!el;
    }), { message: '設定に見えている文字の欄が無い' }).toBe(true);
    const field = page.locator('[data-sh-field="1"]');
    await field.focus();
    await page.keyboard.type('?');
    await expect(field).toHaveValue(/\?/);
    await expect(peek(page)).toBeHidden();

    // 変換中 (isComposing・keyCode 229) の keydown では開かない
    await page.evaluate(() => { if (document.activeElement) document.activeElement.blur(); });
    await page.evaluate(() => {
        document.body.dispatchEvent(new KeyboardEvent('keydown', { key: '?', isComposing: true, bubbles: true }));
        const e = new KeyboardEvent('keydown', { key: '?', bubbles: true });
        Object.defineProperty(e, 'keyCode', { get: () => 229 });
        document.body.dispatchEvent(e);
    });
    await expect(peek(page)).toBeHidden();
});

test('短い押しは出しっぱなし: もう一度押すか Esc で消え、Esc は下の面を閉じない・Mod+/ で入力欄の字は変わらない', async ({ page, browserName }) => {
    test.setTimeout(60_000);
    const mod = await boot(page, browserName);
    await page.keyboard.press('?');
    await page.waitForTimeout(500);
    await expect(peek(page), '短い押しで一覧が一瞬で消えた').toBeVisible();
    await page.keyboard.press('?');
    await expect(peek(page)).toBeHidden();

    // 設定の上で短い押し→Esc は一覧だけを消す
    await openSettingsFocused(page);
    await page.keyboard.press('?');
    await expect(peek(page)).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(peek(page)).toBeHidden();
    await expect(page.locator('#settings-modal')).toHaveClass(/show/);
    await page.keyboard.press('Escape');

    // ⌘K の検索欄で Mod+/ を押している間: 出る・欄の字は変わらない・フォーカスは欄のまま
    await page.keyboard.press(mod + '+k');
    await expect(page.locator('#cmdk-input')).toBeFocused();
    await page.keyboard.type('ab');
    await page.keyboard.down(mod);
    await page.keyboard.down('/');
    await expect(peek(page)).toBeVisible();
    await page.keyboard.down('/');
    await page.waitForTimeout(450);
    await page.keyboard.up('/');
    await page.keyboard.up(mod);
    await expect(peek(page)).toBeHidden();
    await expect(page.locator('#cmdk-input')).toHaveValue('ab');
    await expect(page.locator('#cmdk-input')).toBeFocused();
});

test.describe('390px・タッチ有り (スマホにキーボードをつないだ時)', () => {
    test.use({ viewport: { width: 390, height: 844 }, hasTouch: true });

    test('「?」を押している間に一覧が出て、画面からはみ出さない・離すと消える・⌘K にコマンドは出ない', async ({ page, browserName }) => {
        test.skip(browserName !== 'chromium', '390px は chromium だけで見る');
        await boot(page, browserName);
        expect(await page.evaluate(() => window.matchMedia('(hover: none) and (pointer: coarse)').matches), 'タッチだけの端末の条件が効いていない').toBe(true);
        await page.evaluate(() => { if (document.activeElement) document.activeElement.blur(); });
        await page.keyboard.down('?');
        await expect(peek(page)).toBeVisible();
        expect(await ids(page, 'screen')).toContain('card.open');
        const box = await peek(page).boundingBox();
        expect(box.x, '左にはみ出した').toBeGreaterThanOrEqual(0);
        expect(box.y, '上にはみ出した').toBeGreaterThanOrEqual(0);
        expect(box.x + box.width, '右にはみ出した').toBeLessThanOrEqual(390);
        expect(box.y + box.height, '下にはみ出した').toBeLessThanOrEqual(844);
        expect(await page.evaluate(() => document.documentElement.scrollWidth), '横にスクロールが出た').toBeLessThanOrEqual(390);
        await page.waitForTimeout(450);
        await page.keyboard.up('?');
        await expect(peek(page)).toBeHidden();

        // タッチだけの端末では ⌘K のコマンド「キーボードショートカット」を出さない
        await page.locator('[data-mobile-nav="search"]').click();
        await expect(page.locator('#cmdk-input')).toBeVisible();
        await page.locator('#cmdk-input').fill('ショートカット');
        await expect(page.locator('#cmdk-results')).not.toContainText('キーボードショートカット');
    });
});

test('PC では ⌘K のコマンド「キーボードショートカット」から一覧が開き、✕で閉じる', async ({ page, browserName }) => {
    const mod = await boot(page, browserName);
    await page.keyboard.press(mod + '+k');
    await expect(page.locator('#cmdk-input')).toBeFocused();
    await page.locator('#cmdk-input').fill('ショートカット');
    await expect(page.locator('#cmdk-results .cmdk-item').first()).toContainText('キーボードショートカット');
    await page.keyboard.press('Enter');
    await expect(modal(page)).toHaveClass(/show/);
    expect(await ids(page, 'global', '#shortcut-help-modal')).toContain('help.open');
    await page.locator('#shortcut-help-close').click();
    await expect(modal(page)).not.toHaveClass(/show/);
});

// 面の上で押した時も一覧は inert の外 (読み上げに乗る)
test('面 (設定) の上で押している間の一覧は inert にならない', async ({ page, browserName }) => {
    await boot(page, browserName);
    await openSettingsFocused(page);
    await page.keyboard.down('?');
    await expect(peek(page)).toBeVisible();
    expect(await page.evaluate(() => !!document.getElementById('shortcut-peek').closest('[inert]')), '一覧が inert の中にある').toBe(false);
    await page.waitForTimeout(450);
    await page.keyboard.up('?');
    await expect(peek(page)).toBeHidden();
});

// 行が画面に収まらない時: 一覧の中が動き、最後の行まで見られる・下の画面は動かない
for (const vp of [{ width: 1280, height: 600, touch: false }, { width: 390, height: 844, touch: true }]) {
    test.describe(`行が多い時 ${vp.width}×${vp.height}`, () => {
        test.use({ viewport: { width: vp.width, height: vp.height }, hasTouch: vp.touch });

        test('押している間はホイールで中が動き、出したままの時は PageDown・↓で動く・中を押しても消えない・下の画面は動かない', async ({ page, browserName }) => {
            test.skip(browserName !== 'chromium', 'chromium で見る');
            test.setTimeout(90_000);
            await boot(page, browserName);
            // 行を増やす (どの画面でも に 30 行)
            await page.evaluate(() => {
                for (let i = 0; i < 30; i++) window.Shortcuts.DEFS.push({ id: `test.extra${i}`, keys: [`F${(i % 12) + 1}`], screens: ['global'], label: `足した行 ${i}`, inInput: false, src: 'js/ui/shortcuts.js' });
            });
            const scrolls = () => page.evaluate(() => [window.scrollY, ...[...document.querySelectorAll('*')].filter((e) => e.scrollTop > 0 && e.id !== 'shortcut-peek-body').map((e) => e.id || e.className)]);
            const before = await scrolls();
            const body = page.locator('#shortcut-peek-body');
            const lastRow = page.locator('#shortcut-peek-body .shortcut-row').last();
            const lastVisible = async () => {
                const b = await body.boundingBox();
                const r = await lastRow.boundingBox();
                return r.y + r.height <= b.y + b.height + 1;
            };
            await page.evaluate(() => { if (document.activeElement) document.activeElement.blur(); });

            // 押している間: 下の端に続きの印・ホイールで最後の行まで動く
            await page.keyboard.down('?');
            await expect(peek(page)).toBeVisible();
            expect(await body.evaluate((e) => e.scrollHeight > e.clientHeight), '行が収まってしまい、動かす場面にならない').toBe(true);
            await expect(peek(page)).toHaveAttribute('data-more', '');
            const pb = await peek(page).boundingBox();
            expect(pb.y + pb.height, '一覧が画面の下にはみ出した').toBeLessThanOrEqual(vp.height);
            await page.mouse.move(pb.x + pb.width / 2, pb.y + pb.height / 2);
            for (let i = 0; i < 20 && !(await lastVisible()); i++) await page.mouse.wheel(0, 400);
            expect(await lastVisible(), 'ホイールで最後の行まで動かない').toBe(true);
            await expect(peek(page)).not.toHaveAttribute('data-more', '');
            expect(await scrolls(), '下の画面が動いた').toEqual(before);
            await page.waitForTimeout(450);
            await page.keyboard.up('?');
            await expect(peek(page)).toBeHidden();

            // 短い押しで出したまま: PageDown・↓で動く・中を押しても消えない・外を押すと消える
            await page.keyboard.press('?');
            await expect(peek(page)).toBeVisible();
            expect(await body.evaluate((e) => e.scrollTop)).toBe(0);
            for (let i = 0; i < 20 && !(await lastVisible()); i++) await page.keyboard.press('PageDown');
            expect(await lastVisible(), 'PageDown で最後の行まで動かない').toBe(true);
            await page.keyboard.press('ArrowUp');
            expect(await lastVisible(), '↑で上へ動かない').toBe(false);
            expect(await scrolls(), '下の画面が動いた').toEqual(before);
            const pb2 = await peek(page).boundingBox();
            await page.mouse.click(pb2.x + pb2.width / 2, pb2.y + pb2.height / 2);
            await expect(peek(page), '一覧の中を押したら消えた').toBeVisible();
            await page.mouse.click(2, vp.height - 2);
            await expect(peek(page)).toBeHidden();
        });
    });
}
