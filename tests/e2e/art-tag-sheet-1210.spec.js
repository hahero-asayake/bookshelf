// イシュー#1210 (設計書24 の外27・外28・外29・候38・この回1・L-7 の順5): タグを選ぶ面。
// 打ちかけの字は、閉じる4通り (×・外側・Esc・「戻る」) で付き、離れる・読み直す・別の端末の変更・保存の失敗では消えない。
// 上限を超えたら字を切らずに理由を出す。外したタグは［元に戻す］で元の位置へ戻る。
import { test, expect } from './helpers/test-base.js';
import { art, bootFaces, openArticle, reloadAndOpen, face, openFace, openSheet, pressOutside, leaveSettings, expireLogin, toSettingsFromBar, kb, isRed, rect } from './helpers/art-finish-faces.js';
import { getArtDraft, flushArtSaveAndRemote } from './helpers/art-editor.js';
import { failHubWritesForTest } from './helpers/gate-hub.js';

const S = '#art-tag-sheet';
const input = (page) => page.locator('#art-tag-new');
const note = (page) => page.locator('#art-tag-sheet-note');
const row = (page, label) => page.locator(`.art-tag-item[data-tag-label="${label}"]`);
const tags = async (page) => (await getArtDraft(page)).tags;
const WAYS = {
    '×': async (page) => page.locator('#art-tag-sheet-done').click(),
    '外側': async (page) => pressOutside(page, S),
    'Esc': async (page) => page.keyboard.press('Escape'),
    '「戻る」': async (page) => page.goBack(),
};

for (const vp of [{ width: 390, height: 844 }, { width: 1280, height: 800 }]) {
    test.describe(`タグを選ぶ面 (イシュー#1210・${vp.width})`, () => {
        test.use({ viewport: vp, hasTouch: vp.width < 600 });

        for (const [name, way] of Object.entries(WAYS)) test(`打ちかけの字は、${name}で閉じると付く。面は「仕上げと送信」の上に重なったまま`, async ({ page }) => {
            const st = await bootFaces(page);
            await openArticle(page);
            await openSheet(page, 'tag');
            await expect.soft(face(page), '面の上に重なる').toBeVisible();
            await input(page).fill('冬の海');
            await way(page);
            await expect(page.locator(S)).toBeHidden();
            await expect(face(page)).toBeVisible();
            await expect(page.locator('#art-tag-row-val')).toHaveText('散歩・冬の海');
            await expect.poll(() => st.saved().find((a) => a.id === 'artA').tags, { timeout: 15000 }).toEqual(['散歩', '冬の海']);
            await page.goBack();
            await expect(face(page)).toBeHidden();
            await expect(page.locator('#art-edit-view')).toBeVisible();
        });

        test('日本語の変換の途中に × を押しても、見えている字がタグになる', async ({ page, browserName }) => {
            await bootFaces(page);
            await openArticle(page);
            await openSheet(page, 'tag');
            await input(page).focus();
            if (browserName === 'chromium') { // 本物の変換
                const cdp = await page.context().newCDPSession(page);
                await cdp.send('Input.imeSetComposition', { text: 'ふゆのうみ', selectionStart: 5, selectionEnd: 5 });
            } else await input(page).evaluate((el) => {
                el.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true }));
                el.value = 'ふゆのうみ';
                el.dispatchEvent(new InputEvent('input', { bubbles: true, isComposing: true }));
            });
            await expect(input(page)).toHaveValue('ふゆのうみ');
            await page.locator('#art-tag-sheet-done').click();
            await expect(page.locator(S)).toBeHidden();
            expect(await tags(page)).toEqual(['散歩', 'ふゆのうみ']);
        });

        test('打ちかけの字は、設定へ移って戻っても欄に残り、閉じると付く', async ({ page }) => {
            const st = await bootFaces(page, { plan: 'plus' });
            await openArticle(page);
            await expireLogin(page, st);
            await openSheet(page, 'tag');
            await row(page, '読書').click();
            await input(page).fill('冬の海');
            await toSettingsFromBar(page);
            st.hub.failWrites = false;
            await leaveSettings(page);
            await expect(face(page)).toBeVisible();
            await openSheet(page, 'tag');
            await expect(input(page)).toHaveValue('冬の海');
            await page.locator('#art-tag-sheet-done').click();
            expect(await tags(page)).toEqual(['散歩', '読書', '冬の海']);
        });

        test('打ちかけの字は、読み直しても欄に残る', async ({ page }) => {
            await bootFaces(page);
            await openArticle(page);
            await openSheet(page, 'tag');
            await input(page).fill('冬の海');
            await reloadAndOpen(page);
            await openSheet(page, 'tag');
            await expect(input(page)).toHaveValue('冬の海');
            await page.locator('#art-tag-sheet-done').click();
            expect(await tags(page)).toEqual(['散歩', '冬の海']);
            // 付けた後は控えが残らない
            await openSheet(page, 'tag');
            await expect(input(page)).toHaveValue('');
        });

        test('打ちかけの字は、別の端末の変更が届いても消えない。両方のタグが付く', async ({ page }) => {
            const st = await bootFaces(page);
            await openArticle(page);
            await openSheet(page, 'tag');
            await row(page, '読書').click();
            await input(page).fill('冬の海');
            st.other((a) => { if (a.id === 'artA') { a.tags = [...a.tags, '別の端末']; a.updatedAt = '2026-11-02T00:00:00.000Z'; } });
            await flushArtSaveAndRemote(page);
            await expect.poll(() => tags(page), { timeout: 15000 }).toContain('別の端末');
            await expect(page.locator(S)).toBeVisible();
            await expect(input(page)).toHaveValue('冬の海');
            await page.locator('#art-tag-sheet-done').click();
            await expect.poll(() => [...st.saved().find((a) => a.id === 'artA').tags].sort(), { timeout: 15000 }).toEqual(['冬の海', '別の端末', '散歩', '読書'].sort());
        });

        test('打ちかけの字は、保存に失敗しても消えない。戻ったら保存先へ届く', async ({ page }) => {
            const st = await bootFaces(page);
            await openArticle(page);
            await openSheet(page, 'tag');
            failHubWritesForTest(st.hub);
            await row(page, '読書').click();
            await input(page).fill('冬の海');
            await flushArtSaveAndRemote(page).catch(() => {});
            await expect(input(page)).toHaveValue('冬の海');
            await page.locator('#art-tag-sheet-done').click();
            expect(await tags(page)).toEqual(['散歩', '読書', '冬の海']);
            st.hub.failWrites = false;
            await flushArtSaveAndRemote(page);
            await expect.poll(() => st.saved().find((a) => a.id === 'artA').tags, { timeout: 30000 }).toEqual(['散歩', '読書', '冬の海']);
        });

        test('行を押して付けた・外した時は欄が空になり、絞るために打った字はタグにならない', async ({ page }) => {
            await bootFaces(page);
            await openArticle(page);
            await openSheet(page, 'tag');
            await input(page).fill('冬');
            await row(page, '冬の散歩道').click();
            await expect(input(page)).toHaveValue('');
            await page.locator('#art-tag-sheet-done').click();
            expect(await tags(page)).toEqual(['散歩', '冬の散歩道']);
            await openSheet(page, 'tag');
            await input(page).fill('冬');
            await row(page, '冬の散歩道').click(); // 外す
            await expect(input(page)).toHaveValue('');
            await page.locator('#art-tag-sheet-done').click();
            expect(await tags(page)).toEqual(['散歩']);
        });

        test('1個の上限を超えたら、字を切らずに理由を赤で出し、＋を押せない。閉じる3通りで閉じない', async ({ page }) => {
            await bootFaces(page);
            await openArticle(page);
            await openSheet(page, 'tag');
            await input(page).fill('あいうえおかきくけこさし');
            await expect(input(page)).toHaveValue('あいうえおかきくけこさし');
            await expect(note(page)).toHaveText('1個10字までです（2字超過）。');
            expect(await isRed(note(page))).toBe(true);
            await expect(page.locator('#art-tag-new-add')).toBeDisabled();
            for (const w of ['×', 'Esc', '「戻る」']) {
                await WAYS[w](page);
                await expect(page.locator(S), `${w}で閉じない`).toBeVisible();
                await expect(input(page)).toHaveValue('あいうえおかきくけこさし');
            }
            await input(page).fill('あいうえおかきくけこ');
            await expect(note(page)).toBeHidden();
            await page.locator('#art-tag-sheet-done').click();
            await expect(page.locator(S)).toBeHidden();
            expect(await tags(page)).toEqual(['散歩', 'あいうえおかきくけこ']);
        });

        test('合計の上限を超えたら「合計30字までです（2字超過）。」。1個も超えた時は1個の文だけ', async ({ page }) => {
            await bootFaces(page, { articles: [art('artA', '冬の散歩', { tags: ['あいうえおかきくけこ', 'さしすせそたちつてと', 'なにぬねの'] })] });
            await openArticle(page);
            await openSheet(page, 'tag');
            await expect(page.locator('#art-tag-sheet-rest')).toHaveText('あと 5字・2個');
            await input(page).fill('はひふへほまみ');
            await expect(note(page)).toHaveText('合計30字までです（2字超過）。');
            expect(await isRed(note(page))).toBe(true);
            await expect(page.locator('#art-tag-new-add')).toBeDisabled();
            await input(page).fill('はひふへほまみむめもや');
            await expect(note(page)).toHaveText('1個10字までです（1字超過）。');
        });

        for (const w of ['×', 'Esc', '「戻る」']) test(`打っている間にタグが5個になっても欄を直せる。字を消せば${w}で閉じる`, async ({ page }) => {
            const st = await bootFaces(page);
            await openArticle(page);
            await openSheet(page, 'tag');
            await row(page, '読書').click();
            await input(page).fill('冬の海');
            st.other((a) => { if (a.id === 'artA') { a.tags = [...a.tags, '一', '二', '三']; a.updatedAt = '2026-11-02T00:00:00.000Z'; } });
            await flushArtSaveAndRemote(page);
            await expect.poll(async () => (await tags(page)).length, { timeout: 15000 }).toBe(5);
            await expect(input(page)).toHaveValue('冬の海');
            await expect(input(page)).toBeEnabled();
            await expect(note(page)).toHaveText('5個までです');
            expect(await isRed(note(page))).toBe(true);
            await WAYS[w](page);
            await expect(page.locator(S)).toBeVisible();
            await input(page).fill('');
            await WAYS[w](page);
            await expect(page.locator(S)).toBeHidden();
            expect(await tags(page)).toHaveLength(5);
        });

        test('残りは「あと 28字・4個」の1つだけ。欄のすぐ下に在る', async ({ page }) => {
            await bootFaces(page);
            await openArticle(page);
            await openSheet(page, 'tag');
            await expect(page.locator('#art-tag-sheet-rest')).toHaveText('あと 28字・4個');
            for (const id of ['#art-tag-sheet-total', '#art-tag-sheet-count', '#art-tag-new-each']) await expect(page.locator(id)).toHaveCount(0);
            const [i, r, l] = await Promise.all([rect(input(page)), rect(page.locator('#art-tag-sheet-rest')), rect(page.locator('#art-tag-sheet-list'))]);
            expect(r.top).toBeGreaterThanOrEqual(i.bottom - 1);
            expect(r.bottom).toBeLessThanOrEqual(l.top + 1);
        });

        test('外すと「散歩を外しました。」と［元に戻す］が出て、押すと元の位置へ戻る。次の付け外しで知らせは消える', async ({ page }) => {
            await bootFaces(page, { articles: [art('artA', '冬の散歩', { tags: ['散歩', '読書', '小説'] })] });
            await openArticle(page);
            await openSheet(page, 'tag');
            await row(page, '読書').click();
            const toast = page.locator('.toast', { hasText: '読書を外しました。' });
            await expect(toast).toBeVisible();
            await toast.getByRole('button', { name: '元に戻す' }).click();
            await expect(row(page, '読書')).toHaveAttribute('aria-checked', 'true');
            expect(await tags(page)).toEqual(['散歩', '読書', '小説']);
            await row(page, '散歩').click();
            await expect(page.locator('.toast', { hasText: '散歩を外しました。' })).toBeVisible();
            await row(page, '散歩').click();
            await expect(page.locator('.toast', { hasText: '散歩を外しました。' })).toHaveCount(0);
        });

        test('「戻る」で進んだ段は、「進む」でタグの面まで開き直せる。続けて2回「戻る」を押しても、付けられない字は消えない', async ({ page }) => {
            await bootFaces(page);
            await openArticle(page);
            await openSheet(page, 'tag');
            await page.goBack();
            await expect(page.locator(S)).toBeHidden();
            await page.goForward();
            await expect(page.locator(S)).toBeVisible();
            await expect(face(page)).toBeVisible();
            await input(page).fill('あいうえおかきくけこさし');
            for (let i = 0; i < 2; i++) { await page.goBack(); await expect(page.locator(S)).toBeVisible(); await expect(note(page)).toBeVisible(); }
            await expect(input(page)).toHaveValue('あいうえおかきくけこさし');
            await input(page).fill('');
            await page.goBack();
            await expect(page.locator(S)).toBeHidden();
            await expect(face(page)).toBeVisible();
            await page.goBack();
            await expect(face(page)).toBeHidden();
            await expect(page.locator('#art-edit-view')).toBeVisible();
            await page.goBack();
            await expect(page.locator('#art-list-view')).toBeVisible();
        });

        test('まとめて付ける時は、［2件に付ける］で打ちかけも付き、×では付かない', async ({ page }) => {
            const st = await bootFaces(page, { articles: [art('artA', '冬の散歩'), art('artB', '別の記事', { tags: ['小説'] })] });
            await page.evaluate(() => window.bookshelf.openPublishPagesModal());
            await page.locator('#art-list-select').click();
            for (const id of ['artA', 'artB']) await page.locator(`#art-list .pp-card[data-id="${id}"] .pp-card-art`).first().click();
            await page.locator('#art-bulk-tag').click();
            await input(page).fill('冬の海');
            await page.locator('#art-tag-sheet-done').click();
            await expect(page.locator(S)).toBeHidden();
            expect(st.saved().map((a) => a.tags)).toEqual([[], ['小説']]);
            await page.locator('#art-bulk-tag').click();
            await input(page).fill('冬の海');
            await page.locator('#art-tag-bulk-apply').click();
            await expect(page.locator(S)).toBeHidden();
            await expect.poll(() => st.saved().map((a) => a.tags), { timeout: 15000 }).toEqual([['冬の海'], ['小説', '冬の海']]);
        });
    });
}

test.describe('タグの面とキーボード (イシュー#1210・390)', () => {
    test.use({ viewport: { width: 390, height: 844 }, hasTouch: true });
    const KB = 336;
    /** 右上の × が、見える範囲 (キーボードより上) に全部入っている */
    const xShown = (page, id) => expect.poll(async () => { const r = await rect(page.locator(id)); return r.top >= 0 && r.bottom <= 844 - KB; }, { message: '× が見える' }).toBe(true);
    const manyTags = Array.from({ length: 30 }, (_, i) => art('m' + i, '記事' + i, { tags: ['多いタグ' + i] }));

    test('「仕上げと送信」の上: 欄で打つ間、欄の下の端がキーボードより上に在る', async ({ page }) => {
        await bootFaces(page, { keyboard: true, articles: [art('artA', '冬の散歩', { tags: ['散歩'] }), ...manyTags] });
        await openArticle(page);
        await openSheet(page, 'tag');
        await input(page).tap();
        await kb(page, KB);
        await expect.poll(async () => (await rect(input(page))).bottom).toBeLessThanOrEqual(844 - KB);
        expect((await rect(input(page))).top).toBeGreaterThanOrEqual(0);
        await xShown(page, '#art-tag-sheet-done');
        await input(page).blur();
        await kb(page, 0);
        await expect.poll(async () => Math.round((await rect(page.locator(S + ' .art-add-sheet-panel'))).bottom)).toBe(844);
    });

    test('一覧の上 (まとめて付ける): 欄で打つ間、欄の下の端がキーボードより上に在る', async ({ page }) => {
        await bootFaces(page, { keyboard: true, articles: [art('artA', '冬の散歩'), ...manyTags] });
        await page.evaluate(() => window.bookshelf.openPublishPagesModal());
        await page.locator('#art-list-select').click();
        await page.locator('#art-list .pp-card[data-id="artA"] .pp-card-art').first().click();
        await page.locator('#art-bulk-tag').click();
        await input(page).tap();
        await kb(page, KB);
        await expect.poll(async () => (await rect(input(page))).bottom).toBeLessThanOrEqual(844 - KB);
        expect((await rect(input(page))).top).toBeGreaterThanOrEqual(0);
        await xShown(page, '#art-tag-sheet-done');
    });

    test('「送り先の設定」: 2つの欄を移っても、打っている欄がキーボードより上に在る', async ({ page }) => {
        await bootFaces(page, { keyboard: true, target: 'github' });
        await openArticle(page);
        await openFace(page);
        await openSheet(page, 'target');
        for (const id of ['#setting-affiliate-id', '#setting-ogp-site-name', '#setting-affiliate-id']) {
            await page.locator(id).focus(); // 欄から欄へ移る時は、キーボードの高さが変わらない (resize が来ない)
            if (id === '#setting-affiliate-id') await kb(page, KB);
            await expect.poll(async () => (await rect(page.locator(id))).bottom, { message: id }).toBeLessThanOrEqual(844 - KB);
            expect((await rect(page.locator(id))).top, id).toBeGreaterThanOrEqual(0);
            await xShown(page, '#art-target-sheet-done');
        }
    });
});
