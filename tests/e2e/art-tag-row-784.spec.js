// イシュー#784 step3: 書く画面の題の下のタグの行 (#art-tag-row) と、タグを選ぶ画面 (#art-tag-sheet)。
// 390幅で、行→画面→新しいタグを付ける→外す→Esc は画面だけ閉じる、上限の数字と打てる長さ、切り替え '0' で出ない を見る。
// (公開パネル・一覧から開く・webkit・戻るの段は step4・5 で足す)
import { test, expect } from './helpers/test-base.js';
import { bootAppForTest } from './helpers/gate-setup.js';
import { getArtDraft, enterArtEdit, openArtPublishFace } from './helpers/art-editor.js';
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
    await enterArtEdit(page);
    await expect(page.locator('#art-edit-view')).toHaveAttribute('data-art-mode', 'edit');
}

test('「仕上げとpush」のタグの行から開いて、新しいタグを付け・外し、Esc は画面だけ閉じる', async ({ page }) => {
    await openEditor(page);
    await openArtPublishFace(page); // #1065: タグの行は「仕上げとpush」の面に在る
    const row = page.locator('#art-tag-row');
    await expect(row).toBeVisible();
    await expect(page.locator('#art-tag-row-val')).toHaveText('タグを付ける');
    const box = await row.boundingBox();
    expect(box.height).toBeGreaterThanOrEqual(44);
    await row.click();
    const sheet = page.locator('#art-tag-sheet');
    await expect(sheet).toBeVisible();
    await expect(page.locator('#art-tag-sheet-rest')).toHaveText('あと 30字・5個');
    // 1個は10字まで。超えた字は切らず、理由を出して＋を押せなくする (イシュー#1210)
    const input = page.locator('#art-tag-new');
    await input.fill('あいうえおかきくけこさし');
    await expect(input).toHaveValue('あいうえおかきくけこさし');
    await expect(page.locator('#art-tag-sheet-note')).toHaveText('1個10字までです（2字超過）。');
    await expect(page.locator('#art-tag-new-add')).toBeDisabled();
    await input.fill('エッセイ');
    await input.press('Enter');
    await expect(input).toHaveValue('');
    await expect(page.locator('#art-tag-sheet-rest')).toHaveText('あと 26字・4個');
    await expect(page.locator('#art-tag-row-val')).toHaveText('エッセイ');
    await expect.poll(() => getArtDraft(page).then(d => d.tags)).toEqual(['エッセイ']);
    // 半角は 0.5 字
    await input.fill('kindle');
    await page.locator('#art-tag-new-add').click();
    await expect(page.locator('#art-tag-sheet-rest')).toHaveText('あと 23字・3個');
    await expect(page.locator('#art-tag-row-val')).toHaveText('エッセイ・kindle');
    // 行を押すと外れる
    const item = page.locator('.art-tag-item[data-tag-label="エッセイ"]');
    await expect(item).toHaveAttribute('aria-checked', 'true');
    await item.click();
    await expect(item).toHaveAttribute('aria-checked', 'false');
    await expect(page.locator('#art-tag-row-val')).toHaveText('kindle');
    // 390 幅で見出しと × が重ならず、残りの字が欄と一覧の間に在り、横に溢れない
    const geo = await page.evaluate(() => {
        const r = (id) => document.getElementById(id).getBoundingClientRect();
        const panel = document.querySelector('#art-tag-sheet .art-add-sheet-panel');
        return { t: panel.querySelector('.art-add-sheet-hd').getBoundingClientRect(), i: r('art-tag-new'), c: r('art-tag-sheet-rest'), l: r('art-tag-sheet-list'), d: r('art-tag-sheet-done'), sw: panel.scrollWidth, cw: panel.clientWidth, vw: innerWidth };
    });
    expect(geo.t.right).toBeLessThanOrEqual(geo.d.left);
    expect(geo.c.top).toBeGreaterThanOrEqual(geo.i.bottom);
    expect(geo.c.bottom).toBeLessThanOrEqual(geo.l.top);
    expect(geo.d.right).toBeLessThanOrEqual(geo.vw);
    expect(geo.sw).toBeLessThanOrEqual(geo.cw);
    await page.keyboard.press('Escape');
    await expect(sheet).toBeHidden();
    await expect(page.locator('#art-edit-view')).toBeVisible();
});

test('5個の時は欄を打てない・上限を超える行は押せない', async ({ page }) => {
    await openEditor(page);
    await openArtPublishFace(page);
    await page.locator('#art-tag-row').click();
    const input = page.locator('#art-tag-new');
    for (const t of ['一', '二', '三', '四', '五']) { await input.fill(t); await input.press('Enter'); }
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

// 「仕上げとpush」のタグの行→タグを選ぶ画面→× で面へ戻る・「戻る」で段が崩れない (イシュー#784 step4 案1・#1065)
test('仕上げとpush→タグ→×→仕上げとpush、戻るは タグの画面→面→書く画面→一覧 の順に1つずつ', async ({ page }) => {
    await openEditor(page);
    await openArtPublishFace(page);
    const face = page.locator('#art-publish-modal');
    const row = page.locator('#art-tag-row');
    const sheet = page.locator('#art-tag-sheet');
    const val = page.locator('#art-tag-row-val');
    // 入力欄を直に出さず、「タグ」の行から選ぶ画面を開く
    await expect(row).toBeVisible();
    await expect(page.locator('#art-tag-input')).toBeHidden();
    await expect(val).toHaveText('タグを付ける');
    await row.click();
    await expect(sheet).toBeVisible();
    for (const t of ['旅', 'ミステリー小説の名作', '秋']) {
        await page.locator('#art-tag-new').fill(t);
        await page.locator('#art-tag-new').press('Enter');
    }
    await page.click('#art-tag-sheet-done');
    await expect(sheet).toBeHidden();
    await expect(face).toBeVisible();
    await expect(val).toHaveText('旅・ミステリー小説の名作・秋');
    // 390px: タグの行は、見た目・広告・送り先の行と アイコン・名前・今の値の左端が縦にそろい、横にはみ出さない
    const geo = await page.evaluate(() => {
        const r = (el) => el.getBoundingClientRect();
        const rows = ['art-look-btn', 'art-tag-row', 'art-fin-ad-row', 'art-pub-target-change'].map((id) => document.getElementById(id));
        const body = document.querySelector('#art-publish-modal .art-pub-content');
        return {
            icons: rows.map((el) => r(el.querySelector('.h-icon')).left),
            names: rows.map((el) => r(el.querySelector('.art-tag-row-lbl')).left),
            vals: rows.map((el) => r(el.querySelector('.art-tag-row-lbl').nextElementSibling).left),
            rights: rows.map((el) => r(el).right),
            bodyRight: r(body).right, sw: body.scrollWidth, cw: body.clientWidth,
        };
    });
    for (const k of ['icons', 'names', 'vals']) for (const x of geo[k]) expect(Math.abs(x - geo[k][0]), `${k} ${JSON.stringify(geo)}`).toBeLessThan(1);
    for (const x of geo.rights) expect(x).toBeLessThanOrEqual(geo.bodyRight + 0.5);
    expect(geo.sw).toBeLessThanOrEqual(geo.cw);
    // 戻る: タグの画面だけ閉じ、面は残る
    await row.click();
    await expect(sheet).toBeVisible();
    await page.goBack();
    await expect(sheet).toBeHidden();
    await expect(face).toBeVisible();
    // 戻る: 面が閉じて書く画面 (一覧へは戻らない)
    await page.goBack();
    await expect(face).toBeHidden();
    await expect(page.locator('#art-edit-view')).toBeVisible();
    // さらに戻ると一覧 (段が余分に残っていない)
    await page.goBack();
    await expect(page.locator('#art-list-view')).toBeVisible();
});
