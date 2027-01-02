// イシュー#1210 (設計書24 の外30・L-7 の順5): 「仕上げと送信」の上の1枚から設定へ移る → 記事の画面が見えない → 「←」「戻る」で
// 「仕上げと送信」へ帰る。移る・読み直す・人が替わる、のどれでも、打った字の行き先が決まっている事を見る。
import { test, expect } from './helpers/test-base.js';
import { art, bootFaces, switchUser, openArticle, reloadAndOpen, face, openFace, openSheet, leaveSettings, expireLogin, toSettingsFromBar } from './helpers/art-finish-faces.js';
import { getArtDraft } from './helpers/art-editor.js';

const tags = async (page) => (await getArtDraft(page)).tags;
/** 画面の決まった所に出ている物の入れ物の id (記事の画面が見えているか・下のメニューが見えるか) */
const shownAt = (page, x, y) => page.evaluate(([x, y]) => {
    const el = document.elementFromPoint(x < 0 ? innerWidth + x : x, y < 0 ? innerHeight + y : y);
    const h = el && el.closest('#settings-modal, #publish-pages-modal, #art-publish-modal, #mobile-bottom-nav, #app-sidebar');
    return h ? h.id : 'ほか';
}, [x, y]);
/** 記事の画面の字が、画面のどこかに見えているか (重なりの裏でなく、描かれているか) */
const articleVisible = (page) => page.locator('#art-publish-header').isVisible();

const FROM = {
    広告: async (page) => { const s = await openSheet(page, 'ad'); await s.locator('[data-settings="account-section"]').click(); },
    送り先: async (page) => { const s = await openSheet(page, 'target'); await s.locator('#art-pub-github-link [data-settings]').click(); },
    タグ: async (page, st) => {
        await expireLogin(page, st); // タグの面の中に設定への口は無い。上の帯の［ログインし直す］から移る
        await openSheet(page, 'tag');
        await toSettingsFromBar(page);
        st.hub.failWrites = false;
    },
};

for (const vp of [{ width: 390, height: 844 }, { width: 1280, height: 800 }]) {
    test.describe(`設定へ移って戻る (イシュー#1210・${vp.width})`, () => {
        test.use({ viewport: vp, hasTouch: vp.width < 600 });

        for (const [name, go] of Object.entries(FROM)) for (const how of ['←', '戻る']) {
            test(`${name}の面から設定へ移ると記事の画面が見えず、「${how}」で「仕上げと送信」へ帰る`, async ({ page }) => {
                const st = await bootFaces(page, { 送り先: { target: 'github' }, タグ: { plan: 'plus' } }[name] || {});
                await openArticle(page);
                await go(page, st);
                await expect(page.locator('#settings-modal')).toBeVisible();
                await expect(page.locator('#settings-back')).toBeVisible();
                expect.soft(await articleVisible(page), '記事の画面が描かれていない').toBe(false);
                if (vp.width > 900) expect.soft(await shownAt(page, 20, 120), '左の列の所').toBe('app-sidebar');
                else expect.soft(await shownAt(page, vp.width / 2, -25), '下の50').toBe('mobile-bottom-nav');
                await leaveSettings(page, how);
                await expect(face(page)).toBeVisible();
                await expect(page.locator('#art-pub-title-text')).toHaveText('仕上げと送信');
                await expect(page.locator('#art-publish-header')).toBeVisible();
                await page.goBack(); // 段が余っていない: 戻る1回で書く画面
                await expect(face(page)).toBeHidden();
                await expect(page.locator('#art-edit-view')).toBeVisible();
            });
        }

        test('設定から左の列・下のメニューで別の画面へ行っても、記事の字とタグが残る', async ({ page }) => {
            const st = await bootFaces(page);
            await openArticle(page);
            const s = await openSheet(page, 'tag');
            await s.locator('.art-tag-item[data-tag-label="読書"]').click();
            await s.locator('#art-tag-sheet-done').click();
            await FROM.広告(page);
            if (vp.width > 900) await page.locator('#app-sidebar .sidebar-brand').click();
            else await page.locator('[data-mobile-nav="home"]').click();
            await expect(page.locator('#dashboard')).toBeVisible();
            await expect(page.locator('#settings-modal')).toBeHidden();
            await expect(page.locator('#publish-pages-modal')).toBeHidden();
            await expect.poll(() => st.saved().find((a) => a.id === 'artA').tags, { timeout: 15000 }).toEqual(['散歩', '読書']);
            await openArticle(page);
            expect(await tags(page)).toEqual(['散歩', '読書']);
            await openFace(page);
            await expect(page.locator('#art-tag-row-val')).toHaveText('散歩・読書');
        });

        if (vp.width > 900) test('設定から左の列の「記事エディタ」へ行くと、記事の一覧が出て「仕上げと送信」は残らない', async ({ page }) => {
            await bootFaces(page);
            await openArticle(page);
            await FROM.広告(page);
            await page.locator('#sidebar-publish').click();
            await expect(page.locator('#settings-modal')).toBeHidden();
            await expect(page.locator('#art-list-view')).toBeVisible();
            await page.waitForTimeout(600); // 遅れて開き直す面が無い
            await expect(face(page)).toBeHidden();
            await expect(page.locator('#art-list-view')).toBeVisible();
        });

        test('設定の間に読み直しが挟まっても、記事を開き直すと、打ちかけのタグと ID の欄の字が残る', async ({ page }) => {
            await bootFaces(page, { plan: 'plus', target: 'github' });
            await openArticle(page);
            await openSheet(page, 'tag');
            await page.locator('#art-tag-new').fill('冬の海');
            await page.goBack(); // 面を閉じると打ちかけは付く。もう1度打って、付けずに移る
            await openSheet(page, 'tag');
            await page.locator('#art-tag-new').fill('灯台');
            await page.evaluate(() => { location.hash = '#/settings'; });
            await expect(page.locator('#settings-modal')).toBeVisible();
            await reloadAndOpen(page);
            expect.soft(await tags(page), '前に付けた分').toContain('冬の海');
            const draft = (await tags(page)).includes('灯台') || await openSheet(page, 'tag').then((s) => s.locator('#art-tag-new').inputValue()) === '灯台';
            expect(draft, '打ちかけの「灯台」は、付いているか欄に残っている').toBe(true);
            if (await page.locator('#art-tag-sheet').isVisible()) await page.locator('#art-tag-sheet-done').click();
            await openSheet(page, 'target');
            await page.locator('#setting-affiliate-id').fill('わたし-22');
            await page.locator('#art-pub-github-link [data-settings]').click();
            await expect(page.locator('#settings-modal')).toBeVisible();
            await reloadAndOpen(page);
            await openSheet(page, 'target');
            await expect(page.locator('#setting-affiliate-id')).toHaveValue('わたし-22');
        });

        test('別の人で入り直した時は、前の人の打ちかけのタグと ID を欄に出さない。B の側へ送らない', async ({ page }) => {
            const st = await bootFaces(page, { plan: 'plus' });
            await openArticle(page);
            await openSheet(page, 'target');
            await page.locator('#setting-affiliate-id').fill('mine-22'); // 正しい字だが、まだ確定していない
            await switchUser(page, st, 'u2');
            const n = st.hub.requests.length;
            await reloadAndOpen(page);
            const sent = st.hub.requests.slice(n).filter((r) => r.method === 'POST' && /publish\/settings/.test(r.path));
            expect(sent, 'B の側への ID の送信').toHaveLength(0);
            expect(st.savedSettings().affiliateId || '').toBe('');
            await openSheet(page, 'target');
            await expect(page.locator('#setting-affiliate-id')).toHaveValue('');
            await page.locator('#art-target-sheet-done').click();
            await openSheet(page, 'tag');
            await page.locator('#art-tag-new').fill('Bの字');
            await switchUser(page, st, 'u3');
            await reloadAndOpen(page);
            expect(await tags(page)).toEqual(['散歩']);
            await openSheet(page, 'tag');
            await expect(page.locator('#art-tag-new')).toHaveValue('');
        });

        test('A が打つ → ログアウト → 記事を開く (欄に残る) → B で入る、でも、タグと ID の欄は B に出ない', async ({ page }) => {
            const st = await bootFaces(page, { storage: 'github', target: 'github' });
            await openArticle(page);
            await openSheet(page, 'target');
            await page.locator('#setting-affiliate-id').fill('わたし-22');
            await page.locator('#art-target-sheet-done').click();
            await openSheet(page, 'tag');
            await page.locator('#art-tag-new').fill('冬の海');
            await switchUser(page, st, null);
            await reloadAndOpen(page);
            await openSheet(page, 'target');
            await expect.soft(page.locator('#setting-affiliate-id'), 'ログアウト中は残る').toHaveValue('わたし-22');
            await page.locator('#art-target-sheet-done').click();
            await openSheet(page, 'tag');
            await expect.soft(page.locator('#art-tag-new'), 'ログアウト中は残る').toHaveValue('冬の海');
            await switchUser(page, st, 'u2');
            await reloadAndOpen(page);
            expect(await tags(page)).toEqual(['散歩']);
            await openSheet(page, 'tag');
            await expect(page.locator('#art-tag-new')).toHaveValue('');
            await page.locator('#art-tag-sheet-done').click();
            await openSheet(page, 'target');
            await expect(page.locator('#setting-affiliate-id')).toHaveValue('');
            await page.locator('#art-target-sheet-done').click();
            expect(await tags(page)).toEqual(['散歩']);
        });
    });
}

test.describe('一覧から開いた「送り先の設定」(イシュー#1210・390)', () => {
    test.use({ viewport: { width: 390, height: 844 }, hasTouch: true });
    test('［設定で連携］→ 設定 →「←」で一覧へ帰り、もう1回の「戻る」で一覧の前へ', async ({ page }) => {
        await bootFaces(page, { target: 'github', articles: [art('artA', '冬の散歩')] });
        await page.evaluate(() => window.bookshelf.openPublishPagesModal());
        await page.locator('#art-dest-open').click();
        await page.locator('#art-target-sheet #art-pub-github-link [data-settings]').click();
        await expect(page.locator('#settings-modal')).toBeVisible();
        await leaveSettings(page);
        await expect(page.locator('#art-list-view')).toBeVisible();
        await expect(page.locator('#art-list .pp-card[data-id="artA"]')).toBeVisible();
        await page.goBack();
        await expect(page.locator('#publish-pages-modal')).toBeHidden();
    });
});
