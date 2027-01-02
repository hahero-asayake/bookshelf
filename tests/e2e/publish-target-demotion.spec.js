// 送り先の格下げ (ADR-099・イシュー#220): 送り先の切替 (自前の GitHub 公開) は「一度決めたら触らない項目」として
// 公開パネルの「送り先」の［変更］の中に畳む (イシュー#1022 で公開の設定の画面から移した)。既定はハブ。自前公開を選ぶと「ハブの索引に載りません」を明示する。
// 配置は 3 幅 (1280 / 900 以下 / スマホ) で boundingBox を数値検証する (UI の整列が弱い→座標で検証してから見せる)。
// ISSUE220_SHOT_DIR を指定すると同じ状態のスクリーンショットも保存する (検証の証跡用・通常の CI では保存しない)。
import { test, expect } from './helpers/test-base.js';
import { mockArticleStorage, openPublishPanelOfNewArticle, openPublishTargetEdit } from './helpers/art-editor.js';
import { READS_ADMIN_URL } from './helpers/gate-hub.js';
import { readFileSync, mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const here = dirname(fileURLToPath(import.meta.url));
const fixtureUserData = readFileSync(join(here, '../fixtures/fixture-userdata.json'), 'utf-8');
const fixtureLibrary = readFileSync(join(here, '../fixtures/fixture-library.json'), 'utf-8');
const SHOT_DIR = process.env.ISSUE220_SHOT_DIR || '';
const HUB = 'https://mockhub.test';

async function boot(page, { target = null, last = null, username = 'alice' } = {}) {
    const errors = [];
    page.on('console', (msg) => { if (msg.type() === 'error') errors.push(msg.text()); });
    page.on('pageerror', (err) => errors.push(String(err)));
    await page.route(`${HUB}/**`, (route) => route.fulfill({ json: { plan: 'free', usedBytes: 0, quotaBytes: 100 * 1048576 } }));
    await page.addInitScript(([userData, library, hub, target, last, username]) => {
        localStorage.setItem('virtualBookshelf_userData', userData);
        localStorage.setItem('virtualBookshelf_library', library);
        localStorage.setItem('bookshelf_sync', JSON.stringify({
            method: 'local',
            hub: { key: 'hk_test', apiBase: hub, email: 'test@example.com', plan: 'free', siteId: 'sid', publicBase: `${hub}/public/sid/`, username, bookshelfBase: username ? `https://bookshelf.asayake.org/${username}/` : null },
            ...(target || last ? { publish: { ...(target ? { target } : {}), ...(last ? { lastPublishedTarget: last } : {}) } } : {})
        }));
    }, [fixtureUserData, fixtureLibrary, HUB, target, last, username]);
    await page.goto('index.html');
    await page.waitForFunction(() => window.bookshelf && window.bookshelf.userData);
    await page.evaluate(() => {
        window.HubAuth.renderSignInButton = () => {};
        window.bookshelf.saveUserData = async () => {};
    });
    await mockArticleStorage(page);
    return errors;
}

async function shot(page, name) {
    if (!SHOT_DIR) return;
    mkdirSync(SHOT_DIR, { recursive: true });
    await page.screenshot({ path: join(SHOT_DIR, `${name}.png`) });
}

test.describe('送り先の格下げ (公開パネルの「送り先」)', () => {
    test('既定 (ハブ): 切替は畳まれている。送り先の行を押すと出て、［完了］で畳む', async ({ page }) => {
        const errors = await boot(page);
        await openPublishPanelOfNewArticle(page);
        const change = page.locator('#art-pub-target-change');
        await expect(change).toHaveAttribute('aria-haspopup', 'dialog');
        await expect(page.locator('#publish-target-select')).toBeHidden();
        await change.click();
        await expect(page.locator('#publish-target-select')).toBeVisible();
        await expect(page.locator('#publish-target-select')).toBeFocused();
        await expect(page.locator('#publish-target-select')).toHaveValue('hub');
        await expect(page.locator('#publish-config-github')).toBeHidden();
        await page.locator('#art-target-sheet-done').click();
        await expect(page.locator('#publish-target-select')).toBeHidden();
        await expect(change).toBeFocused();
        expect(errors).toEqual([]);
    });

    test('自前公開 (GitHub) を選ぶと「索引に載りません」を明示し、リポジトリの欄が出る。ハブに戻すと消える', async ({ page }) => {
        const errors = await boot(page);
        await openPublishPanelOfNewArticle(page);
        await openPublishTargetEdit(page);
        const note = page.locator('#art-target-gh-note');
        await expect(note).toBeHidden();
        await page.selectOption('#publish-target-select', 'github');
        await expect(note).toBeVisible();
        await expect(note).toHaveText('Asayake Reads の一覧・タグ検索には載りません。');
        await expect(page.locator('#publish-config-github')).toBeVisible();
        await page.selectOption('#publish-target-select', 'hub');
        await expect(note).toBeHidden();
        await expect(page.locator('#publish-config-github')).toBeHidden();
        expect(errors).toEqual([]);
    });

    test('自前公開を選んでいて連携がまだの人には、開いた時点で足りない物に出て、押すと欄が開く', async ({ page }) => {
        const errors = await boot(page, { target: 'github' });
        await openPublishPanelOfNewArticle(page);
        const need = page.locator('.art-pub-check-row[data-check="repo"]');
        await expect(need).toBeVisible();
        await expect(page.locator('#art-pub-go')).toBeDisabled();
        await need.click();
        await expect(page.locator('#publish-config-github')).toBeVisible();
        await expect(page.locator('#art-pub-github-link')).toBeVisible();
        await expect(page.locator('#art-target-gh-note')).toBeVisible();
        expect(errors).toEqual([]);
    });

    // 前の送り先に残る記事の知らせ: 今できる手順だけを案内する (イシュー#1022・無くなった「公開を取り消す」を案内しない)
    test('Reads から GitHub へ替えると、残っている記事は管理画面で非公開にすると案内し、入口を出す。戻すと消える', async ({ page }) => {
        await boot(page, { last: 'hub' });
        await openPublishPanelOfNewArticle(page);
        await openPublishTargetEdit(page);
        const warn = page.locator('#publish-switch-warn');
        await expect(warn).toBeHidden();
        await page.selectOption('#publish-target-select', 'github');
        await expect(warn).toContainText('Asayake Reads に残っています。読めなくするには、管理画面で非公開にします。');
        await expect(warn).not.toContainText('取り消');
        await expect(warn.getByRole('link', { name: '管理画面を開く' })).toHaveAttribute('href', READS_ADMIN_URL);
        await page.selectOption('#publish-target-select', 'hub');
        await expect(warn).toBeHidden();
    });

    // URL の名前 (username) が無いと bookshelfBase は null＝管理画面のホストをそこから取ると入口が消える (イシュー#1058)
    test('URL の名前が未設定でも、Reads から GitHub へ替えた時の知らせの入口は管理画面を開く', async ({ page }) => {
        await boot(page, { last: 'hub', username: null });
        await openPublishPanelOfNewArticle(page);
        await openPublishTargetEdit(page);
        await page.selectOption('#publish-target-select', 'github');
        const admin = page.locator('#publish-switch-warn').getByRole('link', { name: '管理画面を開く' });
        await expect(admin).toBeVisible();
        await expect(admin).toHaveAttribute('href', READS_ADMIN_URL);
    });

    test('GitHub から Reads へ替えると、アプリからは消せないと案内する (管理画面の入口は出さない)', async ({ page }) => {
        await boot(page, { target: 'github', last: 'github' });
        await openPublishPanelOfNewArticle(page);
        await openPublishTargetEdit(page);
        await page.selectOption('#publish-target-select', 'hub');
        const warn = page.locator('#publish-switch-warn');
        await expect(warn).toHaveText('前に送信した記事が、自分の GitHub に残っています。アプリからは消せないので、GitHub のリポジトリで消します。');
        await expect(warn.locator('a')).toHaveCount(0);
    });

    for (const [name, w, h] of [['1280', 1280, 800], ['800', 800, 900], ['390', 390, 844]]) {
        test(`配置 (${w}x${h}): 切替の欄の左端が揃い、重ならず、画面内に収まる`, async ({ page }) => {
            await page.setViewportSize({ width: w, height: h });
            const errors = await boot(page);
            await openPublishPanelOfNewArticle(page);
            await shot(page, `publish-target-collapsed-${name}`);
            await openPublishTargetEdit(page);
            await page.selectOption('#publish-target-select', 'github');
            // 未連携の間は案内の1行だけで、選ぶ欄は連携してから出る (イシュー#1210)
            await expect(page.locator('#publish-repo-select')).toBeHidden();
            const linkAlone = await page.locator('#art-pub-github-link').boundingBox(), selAlone = await page.locator('#publish-target-select').boundingBox();
            expect(selAlone.y + selAlone.height, 'セレクト → 連携の案内').toBeLessThanOrEqual(linkAlone.y + 0.5);
            await page.evaluate(() => SyncConfigManager.save({ ...SyncConfigManager.load(), github: { token: 'gho_test' } }));
            await page.locator('#art-target-sheet-done').click(); // 開き直すと、連携した後の姿になる
            await openPublishTargetEdit(page);
            await expect(page.locator('#art-pub-github-link')).toBeHidden();
            await page.locator('#publish-repo-select').scrollIntoViewIfNeeded();
            await shot(page, `publish-target-github-${name}`);
            const box = async (sel) => { const b = await page.locator(sel).boundingBox(); expect(b, sel).not.toBeNull(); return b; };
            const near = (a, b, msg) => expect(Math.abs(a - b), `${msg}: ${a} vs ${b}`).toBeLessThanOrEqual(1);
            const label = await box('label[for="publish-target-select"]'), sel = await box('#publish-target-select');
            const repoLabel = await box('label[for="publish-repo-select"]'), repo = await box('#publish-repo-select');
            near(label.x, sel.x, '送り先のラベルとセレクトの左端');
            near(sel.x, repo.x, '2つのセレクトの左端');
            near(repoLabel.x, repo.x, 'リポジトリのラベルと選択の左端');
            near(sel.width, repo.width, '2つのセレクトの幅');
            expect(label.y + label.height, 'ラベル → セレクト').toBeLessThanOrEqual(sel.y + 0.5);
            expect(sel.y + sel.height, 'セレクト → リポジトリ').toBeLessThanOrEqual(repoLabel.y + 0.5);
            const edit = await box('#art-pub-target-edit');
            expect(repo.x + repo.width, '右が枠内').toBeLessThanOrEqual(edit.x + edit.width + 0.5);
            expect(edit.x + edit.width, '右端が画面内').toBeLessThanOrEqual(w);
            const s = await page.locator('#art-target-sheet .art-add-sheet-panel').evaluate(el => ({ sw: el.scrollWidth, cw: el.clientWidth }));
            expect(s.sw, '横あふれ無し').toBeLessThanOrEqual(s.cw + 1);
            expect(errors).toEqual([]);
        });
    }
});
