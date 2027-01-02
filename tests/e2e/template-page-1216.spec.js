// 読書ノートのテンプレートのページ (イシュー#1216・設計書24 の M-6 と M-8 の順4)。
// 一番守る事: 打ちかけのテンプレートが、確認なしに消えない。保存済みのテンプレートの中身と並びは、開いただけ・閉じただけで変わらない。
// 保存先の中身は、模擬の保存先に届いた private/settings.json の字で比べる。
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { test, expect } from './helpers/test-base.js';
import { openSettingsByClick } from './helpers/settings.js';
import { bootWithPluginStore, loadedPluginIds } from './helpers/plugin-store.js';
import { waitForHubStartupForTest } from './helpers/gate-hub.js';
import { SORTED_STANDARD_IDS as IDS } from './helpers/standard-plugins.js';
import { STORES, STORE_LABEL, createHomeStore, openHome, reopen } from './helpers/home-stores.js';

test.setTimeout(90_000);
const CFG = {
    v: 1, templates: [
        { id: 'reading-memo', name: '読書メモ（記事向け）', body: '## 要点\n\n## 感想\n\n## 引用\n' },
        { id: 'tq', name: '問い', body: '## 問い\n' },
        { id: 'tz', name: 'あとで', body: '## あとで\n- \n' }
    ], defaultId: 'tq'
};
const SETTINGS = 'private/settings.json';
const cfgIn = (text) => JSON.stringify((JSON.parse(text || '{}').pluginConfig || {})['memo-templates']);
const WIDTHS = [[390, 844], [1280, 800]];
const TITLE = '読書ノートのテンプレート';
const ASK = '入力した内容を破棄しますか？';

const face = (page) => page.locator('#book-memo-tpl-page');
const list = (page) => page.locator('#book-memo-tpl-page-body .mt-list');
const name = (page) => page.locator('.mt-name');
const box = (page) => page.locator('.cfm-overlay');
const toast = (page, text) => page.locator('.toast-message', { hasText: text });

async function openTemplates(page) {
    await openSettingsByClick(page, 'longmemo-section');
    await page.locator('#longmemo-tpl-open').click();
    await expect(list(page)).toBeVisible();
}
async function boot(page, { plugins } = {}) {
    const mock = await bootWithPluginStore(page, { files: { [SETTINGS]: JSON.stringify({ pluginConfig: { 'memo-templates': CFG } }) }, ...(plugins ? { plugins } : {}) });
    await expect.poll(() => loadedPluginIds(page), { timeout: 30_000 }).toEqual([...IDS].sort());
    return { ...mock, cfg: () => cfgIn(mock.store.get(SETTINGS)) };
}
async function startTyping(page, kind) {
    if (kind === '新しい') await page.locator('.mt-new').click(); else await page.locator('.mt-row', { hasText: '問い' }).first().click();
    await name(page).fill('打ちかけの名前');
    await page.locator('.mt-body').fill('打ちかけの本文');
}
async function expectTyped(page) {
    await expect(face(page)).toBeVisible();
    await expect(name(page)).toHaveValue('打ちかけの名前');
    await expect(page.locator('.mt-body')).toHaveValue('打ちかけの本文');
}
// 保存の待ち (0.8秒) が流れる時間。送られない事を見る前に待つ
const settle = (page) => page.waitForTimeout(1200);

/** 離れ方。to は［破棄する］の後に着く所 */
const LEAVE = {
    '←': { go: (p) => p.locator('#book-memo-tpl-page-back').click(), to: 'list' },
    '戻る': { go: (p) => p.evaluate(() => history.back()), to: 'list' },
    'Esc': { go: (p) => p.keyboard.press('Escape'), to: 'list' },
    'キャンセル': { go: (p) => p.locator('.mt-cancel').click(), to: 'list' },
    'URL': { go: (p) => p.evaluate(() => { location.hash = '#/home'; }), to: 'home' }
};
async function expectArrived(page, to) {
    if (to === 'list') {
        await expect(list(page)).toBeVisible();
        await expect(name(page)).toHaveCount(0);
        await expect(page.locator('#book-memo-tpl-page-title')).toHaveText(TITLE);
    } else {
        await expect(face(page)).toBeHidden();
        await expect(page.locator('#settings-modal')).toBeHidden();
        await expect(page.locator('#dashboard')).toBeVisible();
    }
}

for (const [width, height] of WIDTHS) test.describe(`幅${width}`, () => {
    test.use({ viewport: { width, height }, hasTouch: width < 900 });

    for (const kind of ['新しい', '直す']) for (const [how, w] of Object.entries(LEAVE)) {
        test(`打ちかけ ${width}・${kind}・${how}: 確かめの箱が1つ出て、［編集を続ける］で字が残り、［破棄する］で離れる`, async ({ page }) => {
            const s = await boot(page);
            await openTemplates(page);
            const before = s.cfg();
            await startTyping(page, kind);
            await w.go(page);
            await expect(box(page)).toHaveCount(1);
            await expect(box(page)).toContainText(ASK);
            await expect(box(page).locator('.cfm-ok')).toHaveText('破棄する');
            await expect(box(page).locator('.cfm-ok')).toHaveClass(/btn-danger/);
            await expectTyped(page);
            await box(page).locator('button', { hasText: '編集を続ける' }).click();
            await expect(box(page)).toHaveCount(0);
            await settle(page); // 遅れて閉じる物が無い
            await expectTyped(page);
            await w.go(page);
            await expect(box(page)).toHaveCount(1);
            await box(page).locator('.cfm-ok').click();
            await expect(box(page)).toHaveCount(0);
            await expectArrived(page, w.to);
            await settle(page);
            expect(s.cfg(), '保存済みのテンプレート').toBe(before);
        });
    }

    test(`打ちかけ ${width}・読み直し: ブラウザの確かめが出る。打つ前と保存した後は出ない`, async ({ page }) => {
        const s = await boot(page);
        const asked = [];
        page.on('dialog', (d) => { asked.push(d.type()); d.accept(); });
        const reload = async () => { await page.reload(); await waitForHubStartupForTest(page); };
        const before = s.cfg();
        await openTemplates(page);
        await page.locator('.mt-row', { hasText: '問い' }).first().click();
        await expect(name(page)).toHaveValue('問い');
        await reload();
        expect(asked, '打つ前').toEqual([]);
        await openTemplates(page);
        await startTyping(page, '直す');
        await reload();
        expect(asked, '打ちかけ').toEqual(['beforeunload']);
        expect(s.cfg(), '保存済みのテンプレート').toBe(before);
        await openTemplates(page);
        await startTyping(page, '直す');
        await page.locator('.mt-save').click();
        await expect(list(page)).toContainText('打ちかけの名前');
        await expect.poll(() => s.cfg()).toContain('打ちかけの名前');
        await reload();
        expect(asked, '保存した後').toEqual(['beforeunload']);
    });

    test(`打っていない時 ${width}: 箱は出ず、どの離れ方でも一覧へ着く。一覧の「戻る」で設定の項目へ着く`, async ({ page }) => {
        await boot(page);
        await openTemplates(page);
        for (const how of ['←', '戻る', 'Esc', 'キャンセル']) {
            await page.locator('.mt-row', { hasText: '問い' }).first().click();
            await expect(name(page)).toHaveValue('問い');
            await LEAVE[how].go(page);
            await expectArrived(page, 'list');
            await expect(box(page)).toHaveCount(0);
        }
        await page.evaluate(() => history.back());
        await expect(face(page)).toBeHidden();
        await expect(page.locator('#longmemo-tpl-open')).toBeVisible();
    });

    test(`箱が出ている間の「戻る」${width}: 箱だけが閉じて、字が残る`, async ({ page }) => {
        await boot(page);
        await openTemplates(page);
        await startTyping(page, '新しい');
        await LEAVE['戻る'].go(page);
        await expect(box(page)).toHaveCount(1);
        await LEAVE['戻る'].go(page);
        await expect(box(page)).toHaveCount(0);
        await settle(page);
        await expectTyped(page);
    });

    test(`通し ${width}: 作る → 打ちかけで離れる → 直す → 消す → 読み直す`, async ({ page }) => {
        const s = await boot(page);
        const saved = () => JSON.parse(s.cfg());
        await openTemplates(page);
        // 作る
        await page.locator('.mt-new').click();
        await name(page).fill('通し');
        await page.locator('.mt-body').fill('## 通し\n');
        await page.locator('.mt-save').click();
        await expect(list(page)).toContainText('通し');
        await expect.poll(() => saved().templates.map((t) => t.name)).toEqual(['読書メモ（記事向け）', '問い', 'あとで', '通し']);
        // 打ちかけで離れる (3つの道)
        for (const how of ['←', '戻る', 'Esc']) {
            await page.locator('.mt-row', { hasText: '通し' }).click();
            await name(page).fill('捨てる名前');
            await LEAVE[how].go(page);
            await expect(box(page)).toContainText(ASK);
            await box(page).locator('.cfm-ok').click();
            await expect(list(page)).toContainText('通し');
        }
        expect(saved().templates[3]).toMatchObject({ name: '通し', body: '## 通し\n' });
        // 直す
        await page.locator('.mt-row', { hasText: '通し' }).click();
        await name(page).fill('通しを直した');
        await page.locator('.mt-save').click();
        await expect(list(page)).toContainText('通しを直した');
        await expect.poll(() => saved().templates[3].name).toBe('通しを直した');
        // 消す: 2度押しでなく、確かめの箱。［キャンセル］では消えない
        await page.locator('.mt-row', { hasText: '通しを直した' }).click();
        const del = page.locator('.mt-del');
        await expect(del).toHaveText('削除');
        await del.click();
        await expect(box(page)).toContainText('テンプレート「通しを直した」を削除しますか？');
        await expect(box(page)).toContainText('取り消せません。書いた読書ノートは変わりません。');
        await expect(box(page).locator('.cfm-ok')).toHaveText('削除');
        await expect(box(page).locator('.cfm-ok')).toHaveClass(/btn-danger/);
        await box(page).locator('button', { hasText: 'キャンセル' }).click();
        await expect(name(page)).toHaveValue('通しを直した');
        await del.click();
        await box(page).locator('.cfm-ok').click();
        await expect(list(page)).not.toContainText('通しを直した');
        await expect(page.locator('.mt-msg', { hasText: 'テンプレート「通しを直した」を削除しました。' }).or(toast(page, 'テンプレート「通しを直した」を削除しました。')).first()).toBeVisible();
        await expect.poll(() => s.cfg()).toBe(JSON.stringify(CFG));
        // 読み直す
        await page.reload();
        await waitForHubStartupForTest(page);
        await openTemplates(page);
        await expect(page.locator('.mt-list .mt-row-name')).toHaveText(['読書メモ（記事向け）', '問い', 'あとで']);
        await expect(page.locator('.mt-row.is-default .mt-row-name')).toHaveText('問い');
    });

    test(`字と形 ${width}: 題・説明・既定なしの行・「既定にする」の切り替え・編集のシート`, async ({ page }) => {
        const s = await boot(page);
        await openTemplates(page);
        await expect(page.locator('#book-memo-tpl-page-title')).toHaveText(TITLE);
        await expect(page.locator('.mt-hint')).toHaveText('★ のテンプレートが新しい読書ノートに入ります。書く途中でも選べます。');
        await expect(page.locator('.mt-none .mt-row-name')).toHaveText('既定なし（タイトルだけ）');
        await expect(page.locator('.mt-none .mt-row-first')).toHaveText('新しい読書ノートは「# タイトル」だけで始まります。');
        await page.locator('.mt-row', { hasText: 'あとで' }).click();
        const row = page.locator('.ui-row', { has: page.locator('.mt-default') });
        await expect(row.locator('.ui-row-name')).toHaveText('既定にする');
        await expect(row.locator('.ui-row-desc')).toHaveText('新しく作る読書ノートに最初から入れます。');
        await expect(row.getByRole('switch')).not.toBeChecked();
        await row.click();
        await expect(row.getByRole('switch')).toBeChecked();
        await page.locator('.mt-save').click();
        await expect.poll(() => JSON.parse(s.cfg()).defaultId).toBe('tz');
        expect(JSON.parse(s.cfg()).templates, '中身と並びは変わらない').toEqual(CFG.templates);
        expect(await face(page).innerText()).not.toMatch(/長文メモ|題名/);
    });
});

test('打ちかけ・⌘K でほかの画面へ: 確かめの箱が出て、［編集を続ける］で字が残り、［破棄する］でページが閉じる', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    const s = await boot(page);
    await openTemplates(page);
    const before = s.cfg();
    await startTyping(page, '直す');
    const goHome = async () => {
        await page.keyboard.press('Control+k');
        await page.locator('#cmdk-input').fill('ホーム');
        await expect(page.locator('#cmdk-results .cmdk-item').first()).toContainText('ホーム');
        await page.keyboard.press('Enter');
        await expect(box(page)).toHaveCount(1);
        await expect(box(page)).toContainText(ASK);
    };
    await goHome();
    await box(page).locator('button', { hasText: '編集を続ける' }).click();
    await settle(page);
    await expectTyped(page);
    await expect(page.locator('#settings-modal')).toHaveClass(/show/); // 下の設定も残る
    // 続けた後も「戻る」が効く
    await LEAVE['戻る'].go(page);
    await expect(box(page)).toHaveCount(1);
    await box(page).locator('button', { hasText: '編集を続ける' }).click();
    await expectTyped(page);
    await goHome();
    await box(page).locator('.cfm-ok').click();
    await expect(face(page)).toBeHidden();
    await expect.poll(() => page.evaluate(() => location.hash)).not.toContain('settings');
    await settle(page);
    expect(s.cfg()).toBe(before);
});

// 前から使っている人の保存先には前の版のプラグインが在り、更新を押すまで残る。本体だけで守れる3つの道を見る
test('前の版のプラグインのまま: 「←」・「戻る」・Esc で確かめの箱が出て、字が残り、［破棄する］で一覧へ着く', async ({ page }) => {
    const f = (n) => readFileSync(fileURLToPath(new URL(`../fixtures/memo-templates-0.4.3/${n}`, import.meta.url)), 'utf8');
    const s = await boot(page, { plugins: { 'memo-templates': { 'manifest.json': f('manifest.json'), 'index.js': f('index.js') } } });
    await openTemplates(page);
    await expect(page.locator('.mt-hint')).toContainText('新しい長文メモ'); // 前の版が動いている
    const before = s.cfg();
    for (const how of ['←', '戻る', 'Esc']) {
        await startTyping(page, '直す');
        await LEAVE[how].go(page);
        await expect(box(page)).toHaveCount(1);
        await box(page).locator('button', { hasText: '編集を続ける' }).click();
        await expectTyped(page);
        await LEAVE[how].go(page);
        await box(page).locator('.cfm-ok').click();
        await expectArrived(page, 'list');
    }
    await settle(page);
    expect(s.cfg()).toBe(before);
});

// 保存先3つ: 一覧を開く・編集を開く・閉じる・捨てる・読み直す、のどれでも中身と並びが変わらない
for (const kind of STORES) test(`開いただけで変わらない・${STORE_LABEL[kind]}: 保存済みのテンプレートの中身と並び`, async ({ page, browserName }) => {
    test.skip(kind === 'local' && browserName === 'webkit', 'WebKit にはブラウザの中のフォルダが無い');
    await page.setViewportSize({ width: 1280, height: 800 });
    const store = createHomeStore(kind, { files: { [SETTINGS]: { pluginConfig: { 'memo-templates': CFG } } } });
    await openHome(page, store);
    const cfg = async () => JSON.stringify((await store.read(SETTINGS)).pluginConfig['memo-templates']);
    const shown = () => page.locator('.mt-list .mt-row-name').allTextContents();
    expect(await cfg(), '開く前').toBe(JSON.stringify(CFG));
    await openTemplates(page);
    const names = await shown();
    expect(names).toEqual(CFG.templates.map((t) => t.name));
    for (const t of names) {
        await page.locator('.mt-row', { hasText: t }).first().click();
        await expect(name(page)).toHaveValue(t);
        await page.locator('#book-memo-tpl-page-back').click();
        await expect(list(page)).toBeVisible();
    }
    await settle(page);
    expect(await cfg(), '開いて閉じた後').toBe(JSON.stringify(CFG));
    await startTyping(page, '直す');
    await page.keyboard.press('Escape');
    await expect.soft(box(page), '確かめの箱').toHaveCount(1);
    if (await box(page).count()) await box(page).locator('.cfm-ok').click();
    await expect(list(page)).toBeVisible();
    await page.keyboard.press('Escape');
    await settle(page);
    expect(await cfg(), '打ちかけを捨てた後').toBe(JSON.stringify(CFG));
    await reopen(page);
    await openTemplates(page);
    expect(await shown(), '読み直した後の並び').toEqual(names);
    expect(await cfg(), '読み直した後').toBe(JSON.stringify(CFG));
});
