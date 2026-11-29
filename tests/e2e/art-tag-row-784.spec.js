// イシュー#784 step3: 書く画面の題の下のタグの行 (#art-tag-row) と、タグを選ぶ画面 (#art-tag-sheet)。
// 390幅で、行→画面→新しいタグを付ける→外す→Esc は画面だけ閉じる、上限の数字と打てる長さ、切り替え '0' で出ない を見る。
// (公開パネル・一覧から開く・webkit・戻るの段は step4・5 で足す)
import { test, expect } from './helpers/test-base.js';
import { bootAppForTest } from './helpers/gate-setup.js';
import { getArtDraft } from './helpers/art-editor.js';
import { createHubStateForTest, seedHubDataForTest, seedHubLoginForTest, mockHubForTest, waitForHubStartupForTest } from './helpers/gate-hub.js';

test.use({ viewport: { width: 390, height: 844 } });

async function openEditor(page, { flag = null } = {}) {
    const hub = createHubStateForTest();
    seedHubDataForTest(hub);
    await seedHubLoginForTest(page, hub, { method: 'hub', library: false });
    await mockHubForTest(page, hub);
    await bootAppForTest(page);
    await waitForHubStartupForTest(page);
    if (flag != null) await page.evaluate((v) => localStorage.setItem('bookshelf.flag.artTagRow', v), flag);
    await page.evaluate(() => window.bookshelf.openPublishPagesModal());
    await page.click('#art-new');
    await expect(page.locator('#art-edit-view')).toBeVisible();
    const edit = page.locator('#art-mode-edit');
    if (await edit.isVisible()) await edit.click();
    await expect(page.locator('#art-edit-view')).toHaveAttribute('data-art-mode', 'edit');
}

test('題の下の行から開いて、新しいタグを付け・外し、Esc は画面だけ閉じる', async ({ page }) => {
    await openEditor(page);
    const row = page.locator('#art-tag-row');
    await expect(row).toBeVisible();
    await expect(page.locator('#art-tag-row-val')).toHaveText('タグを付ける');
    const box = await row.boundingBox();
    expect(box.height).toBeGreaterThanOrEqual(44);
    await row.click();
    const sheet = page.locator('#art-tag-sheet');
    await expect(sheet).toBeVisible();
    await expect(page.locator('#art-tag-sheet-total')).toHaveText('合計 0/30');
    await expect(page.locator('#art-tag-sheet-count')).toHaveText('0/5個');
    // 打てる長さは 10 字 (超える分は入らない)
    const input = page.locator('#art-tag-new');
    await input.fill('あいうえおかきくけこさし');
    await expect(input).toHaveValue('あいうえおかきくけこ');
    await expect(page.locator('#art-tag-new-each')).toHaveText('1個 10/10');
    await input.fill('エッセイ');
    await input.press('Enter');
    await expect(input).toHaveValue('');
    await expect(page.locator('#art-tag-sheet-total')).toHaveText('合計 4/30');
    await expect(page.locator('#art-tag-sheet-count')).toHaveText('1/5個');
    await expect(page.locator('#art-tag-row-val')).toHaveText('エッセイ');
    await expect.poll(() => getArtDraft(page).then(d => d.tags)).toEqual(['エッセイ']);
    // 半角は 0.5 字
    await input.fill('kindle');
    await page.locator('#art-tag-new-add').click();
    await expect(page.locator('#art-tag-sheet-total')).toHaveText('合計 7/30');
    await expect(page.locator('#art-tag-row-val')).toHaveText('エッセイ・kindle');
    // 行を押すと外れる
    const item = page.locator('.art-tag-item[data-tag-label="エッセイ"]');
    await expect(item).toHaveAttribute('aria-checked', 'true');
    await item.click();
    await expect(item).toHaveAttribute('aria-checked', 'false');
    await expect(page.locator('#art-tag-row-val')).toHaveText('kindle');
    // 390 幅で見出しの数字と［完了］が重ならず、横に溢れない
    const geo = await page.evaluate(() => {
        const r = (id) => document.getElementById(id).getBoundingClientRect();
        const panel = document.querySelector('#art-tag-sheet .art-add-sheet-panel');
        return { t: r('art-tag-sheet-total'), c: r('art-tag-sheet-count'), d: r('art-tag-sheet-done'), sw: panel.scrollWidth, cw: panel.clientWidth, vw: innerWidth };
    });
    expect(geo.t.right).toBeLessThanOrEqual(geo.c.left);
    expect(geo.c.right).toBeLessThanOrEqual(geo.d.left);
    expect(geo.d.right).toBeLessThanOrEqual(geo.vw);
    expect(geo.sw).toBeLessThanOrEqual(geo.cw);
    await page.keyboard.press('Escape');
    await expect(sheet).toBeHidden();
    await expect(page.locator('#art-edit-view')).toBeVisible();
});

test('5個の時は欄を打てない・上限を超える行は押せない', async ({ page }) => {
    await openEditor(page);
    await page.locator('#art-tag-row').click();
    const input = page.locator('#art-tag-new');
    for (const t of ['一', '二', '三', '四', '五']) { await input.fill(t); await input.press('Enter'); }
    await expect(page.locator('#art-tag-sheet-count')).toHaveText('5/5個');
    await expect(input).toBeDisabled();
    await expect(page.locator('#art-tag-sheet-note')).toHaveText('5個までです');
    await expect(page.locator('#art-tag-sheet-rest')).toHaveText('あと 25字・0個');
});

test("切り替え '0' では行もタグを選ぶ画面も出さない", async ({ page }) => {
    await openEditor(page, { flag: '0' });
    await expect(page.locator('#art-tag-row')).toBeHidden();
    // 隠れた行を DOM から押しても開かない (開く入口の側で切り替えを見る)
    await page.evaluate(() => document.getElementById('art-tag-row').click());
    await expect(page.locator('#art-tag-sheet')).toBeHidden();
});

// step4 案1 (②承認): 公開パネルの「タグ」の行→タグを選ぶ画面→［完了］で公開パネルへ戻る・「戻る」で段が崩れない
test('公開パネル→タグ→完了→公開パネル、タグの画面で戻ると書く画面へ戻る', async ({ page }) => {
    await openEditor(page);
    const openPub = async () => {
        const headerBtn = page.locator('#art-publish-header');
        if (await headerBtn.isVisible()) await headerBtn.click();
        else await page.click('#art-bar-publish');
        await expect(page.locator('#art-publish-modal')).toBeVisible();
    };
    await openPub();
    // 新しい形では入力欄を出さず、同じ「タグ」の行
    await expect(page.locator('#art-pub-tag-row')).toBeVisible();
    await expect(page.locator('#art-tag-input')).toBeHidden();
    // ハヘロ (2026-11-30): タグは1つにつき1行・無ければ「タグなし」の1行・最後に「タグを編集」
    await expect(page.locator('#art-pub-tag-list .art-pub-tag-item')).toHaveText(['タグなし']);
    await expect(page.locator('#art-pub-tag-row')).toHaveText('タグを編集');
    await page.click('#art-pub-tag-row');
    await expect(page.locator('#art-tag-sheet')).toBeVisible();
    await expect(page.locator('#art-publish-modal')).toBeHidden();
    for (const t of ['旅', 'ミステリー小説の名作', '秋']) {
        await page.locator('#art-tag-new').fill(t);
        await page.locator('#art-tag-new').press('Enter');
    }
    await page.click('#art-tag-sheet-done');
    await expect(page.locator('#art-tag-sheet')).toBeHidden();
    await expect(page.locator('#art-publish-modal')).toBeVisible();
    await expect(page.locator('#art-pub-tag-list .art-pub-tag-name')).toHaveText(['旅', 'ミステリー小説の名作', '秋']);
    // 390px: 行の頭 (アイコン) と名前の左端が縦にそろい、ほかの節の中身 (公開先の見出し・中身) と同じ左端・横にはみ出さない
    const geo = await page.evaluate(() => {
        const r = (el) => el.getBoundingClientRect();
        const items = [...document.querySelectorAll('#art-pub-tag-list .art-pub-tag-item')];
        const edit = document.getElementById('art-pub-tag-row');
        const tgt = document.getElementById('art-pub-target');
        const body = document.querySelector('#art-publish-modal .art-pub-body');
        return {
            icons: items.map(li => r(li.querySelector('.h-icon')).left),
            names: items.map(li => r(li.querySelector('.art-pub-tag-name')).left),
            editIcon: r(edit.querySelector('.h-icon')).left, editName: r(edit.querySelector('span:last-child')).left,
            rights: [...items, edit].map(el => r(el).right),
            tgtLeft: r(tgt).left, bodyRight: r(body).right, sw: body.scrollWidth, cw: body.clientWidth, vw: innerWidth,
        };
    });
    for (const x of [...geo.icons, geo.editIcon]) expect(Math.abs(x - geo.tgtLeft)).toBeLessThan(1);
    for (const x of [...geo.names, geo.editName]) expect(Math.abs(x - geo.names[0])).toBeLessThan(1);
    for (const x of geo.rights) expect(x).toBeLessThanOrEqual(geo.bodyRight + 0.5);
    expect(geo.sw).toBeLessThanOrEqual(geo.cw);
    console.log('[784 pub-tag geo]', JSON.stringify(geo));
    // 戻る: 公開パネルが閉じて書く画面 (一覧へは戻らない)
    await page.goBack();
    await expect(page.locator('#art-publish-modal')).toBeHidden();
    await expect(page.locator('#art-edit-view')).toBeVisible();
    // もう一度: 公開パネル→タグ→戻る＝タグの画面が閉じ、書く画面に居る (公開パネルを開く前の場所)
    await openPub();
    await page.click('#art-pub-tag-row');
    await expect(page.locator('#art-tag-sheet')).toBeVisible();
    await page.goBack();
    await expect(page.locator('#art-tag-sheet')).toBeHidden();
    await expect(page.locator('#art-publish-modal')).toBeHidden();
    await expect(page.locator('#art-edit-view')).toBeVisible();
    // さらに戻ると一覧 (段が余分に残っていない)
    await page.goBack();
    await expect(page.locator('#art-list-view')).toBeVisible();
});
