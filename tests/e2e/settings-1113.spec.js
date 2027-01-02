// イシュー#1113 (ADR-268・269): 設定の画面で出来る操作を、操作の表の行の番号 (T01〜T117) ごとに、幅1280と390で確かめる。
// 試験の名前に、その試験が見ている行の番号を書く。画面の操作だけで書き、アプリの内部は呼ばない。
// 通信は全部模擬 (ハブ・Google・GitHub・支払い)。本物の支払いと本番のアカウントには触らない。
import { test, expect } from './helpers/test-base.js';
import { waitForAppLoaded } from './helpers/app-misc.js';
import { createHubStateForTest, resetHubStateForTest, plusStateForTest, seedHubLoginForTest, mockHubForTest, mockBillingPagesForTest, seedHubDataForTest, waitForHubStartupForTest, mockGoogleSignInForTest, mockHubSessionForTest, HUB_BASE } from './helpers/gate-hub.js';
import { createMockGitHubForTest, seedGitHubDataForTest, mockGitHubForTest, mockGitHubConnectForTest } from './helpers/gate-github.js';
import { stubFolderPickerForTest } from './helpers/gate-local.js';
import { shortenSyncRetryForTest } from './helpers/gate-sync-retry.js';

const hub = createHubStateForTest();
const MAIL = 'taro@example.com';

for (const width of [1280, 390]) {
    const phone = width < 901;
    test.describe(`設定の操作 幅${width}`, () => {
        test.use({ viewport: { width, height: 844 }, hasTouch: phone });

        const T = (page, id) => page.locator(`#${id}`);
        const cat = (page, id) => page.locator(`#settings-master .settings-cat[data-cat="${id}-section"]`);
        const row = (page, name) => page.locator('.settings-section.pane-active .ui-row:visible').filter({ hasText: name });
        const dialogOk = (page) => page.locator('.cfm-overlay .cfm-ok').click();
        const storedSync = (page) => page.evaluate(() => JSON.parse(localStorage.getItem('bookshelf_sync') || '{}'));
        const modal = (page) => page.locator('#settings-modal');

        // login: 'hub' = 保存先もハブ / 'local' = ログイン済みで保存先は端末 / null = 未ログイン
        async function start(page, { login = 'hub', st = {}, hash = '', before } = {}) {
            resetHubStateForTest(hub, st);
            if (login === 'hub') seedHubDataForTest(hub);
            if (login) await seedHubLoginForTest(page, hub, { method: login });
            else {
                await seedHubLoginForTest(page, hub, { method: 'local' });
                await page.addInitScript(() => {
                    if (sessionStorage.getItem('s1113')) return;
                    sessionStorage.setItem('s1113', '1');
                    localStorage.setItem('bookshelf_sync', JSON.stringify({ method: 'local', methodChosen: true }));
                });
            }
            await mockHubForTest(page, hub);
            await mockBillingPagesForTest(page, hub);
            if (before) await before();
            await page.goto(`index.html${hash}`);
            await waitForAppLoaded(page);
            if (login === 'hub') await waitForHubStartupForTest(page);
        }
        async function openList(page) {
            await page.locator(phone ? '[data-mobile-nav="settings"]' : '#sidebar-settings').click();
            await expect(modal(page)).toHaveClass(/show/);
        }
        async function open(page, id) {
            if (!(await modal(page).isVisible())) await openList(page);
            else if (phone && await T(page, 'settings-back').isVisible()) await page.locator('[data-mobile-nav="settings"]').click();
            await cat(page, id).click();
            await expect(T(page, `${id}-section`)).toHaveClass(/pane-active/);
        }

        // 保存先への書き込みを起こす操作 (手動で1冊足す)
        async function addBook(page) {
            await open(page, 'library');
            await T(page, 'add-book-manually').click();
            await T(page, 'manual-asin').fill('B0SET01113');
            await T(page, 'manual-title').fill('設定の試験で足した本');
            await T(page, 'add-manually').click();
            await expect(T(page, 'add-book-results')).toContainText('書籍を追加しました');
            await T(page, 'add-book-modal-close').click();
            await expect(T(page, 'add-book-modal')).toBeHidden();
        }

        // ===== 節の列・戻り方 =====
        test('T01 T02 T03 T04 T05 T07 T08 T09 節の一覧には「←」も×も無く、節のページの「←」は一覧へ戻る', async ({ page }) => {
            await start(page);
            await openList(page);
            await expect(modal(page).locator('.modal-close')).toHaveCount(0);
            await expect(T(page, 'settings-back')).toBeHidden();
            await expect(cat(page, 'admin')).toBeHidden();
            for (const [id, label] of [['account', 'アカウント'], ['sync', '同期'], ['library', '蔵書'], ['longmemo', 'Kindle・読書ノート'], ['display', '表示'], ['guide', 'ヘルプ・開発資料'], ['about', 'アプリ情報']]) {
                await expect(cat(page, id).locator('.settings-cat-tt')).toHaveText(label);
                await cat(page, id).click();
                await expect(T(page, `${id}-section`)).toBeVisible();
                if (!phone) { await expect(T(page, 'settings-back')).toBeHidden(); continue; }
                await expect(T(page, 'settings-md-title')).toHaveText(label);
                await expect(T(page, 'settings-back')).toHaveAttribute('aria-label', '前の画面へ戻る');
                await T(page, 'settings-back').click();
                await expect(cat(page, id)).toBeVisible();
                await expect(T(page, 'settings-back')).toBeHidden();
            }
        });

        test('T06 プラグインの行は専用のページを開く', async ({ page }) => {
            await start(page);
            await openList(page);
            await expect(cat(page, 'plugins').locator('.settings-cat-tt')).toHaveText('プラグイン');
            await cat(page, 'plugins').click();
            await expect(T(page, 'plugins-page')).toBeVisible();
        });

        // ===== アカウント =====
        test('T11 T12 T13 T14 T15 T16 T17 未ログイン: 同意するとログインのボタンが出て、押すとログインする', async ({ page }) => {
            await start(page, { login: null, before: async () => { await mockGoogleSignInForTest(page); await mockHubSessionForTest(page, hub); } });
            await open(page, 'account');
            const sec = T(page, 'account-section');
            await expect(sec).toContainText('Asayake アカウントへの保存、公開、プラン管理にはログインが必要です。');
            await expect(sec.getByRole('link', { name: '利用規約', exact: true })).toHaveAttribute('href', 'legal/terms.html');
            await expect(sec.getByRole('link', { name: 'プライバシーポリシー', exact: true })).toHaveAttribute('href', 'legal/privacy.html');
            await expect(row(page, 'Google でログイン')).toContainText('同意が必要です');
            await expect(T(page, 'account-login-locked')).toHaveAttribute('aria-disabled', 'true');
            await expect(row(page, '無料')).toContainText('100 MB');
            await expect(row(page, 'Plus')).toContainText('年 $5 または 月 $2');
            await T(page, 'account-consent-check').check();
            await expect(T(page, 'account-login-locked')).toBeHidden();
            await sec.locator('.gis-mock-button').first().click();
            await expect.poll(async () => !!((await storedSync(page)).hub || {}).key).toBe(true);
            await expect.poll(() => hub.requests.some((r) => r.path === 'login:/session')).toBe(true);
        });

        test('T66 前に同意した人は、同意の印が入った形で開き、そのままログインのボタンを押せる', async ({ page }) => {
            await start(page, { login: null, before: async () => {
                await mockGoogleSignInForTest(page); await mockHubSessionForTest(page, hub);
                await page.addInitScript(() => {
                    const u = JSON.parse(localStorage.getItem('virtualBookshelf_userData') || '{}');
                    u.settings = { ...(u.settings || {}), ackTermsPrivacy: { at: '2026-12-01T00:00:00Z', v: 'v1.0' } };
                    localStorage.setItem('virtualBookshelf_userData', JSON.stringify(u));
                });
            } });
            await open(page, 'account');
            await expect(T(page, 'account-consent-check')).toBeChecked();
            await expect(T(page, 'account-login-locked')).toBeHidden();
            await T(page, 'account-section').locator('.gis-mock-button').first().click();
            await expect.poll(async () => !!((await storedSync(page)).hub || {}).key).toBe(true);
        });

        test('T18 T19 T20 T21 T68 T71 T72 無料: メールアドレス・プラン・使用量が出て、［更新］で読み直す', async ({ page }) => {
            await start(page);
            await open(page, 'account');
            await expect(T(page, 'account-email')).toHaveText(MAIL);
            await expect(T(page, 'account-plan-badge')).toHaveText('無料');
            await expect(T(page, 'account-usage-used')).toContainText('10.0 MB');
            await expect(T(page, 'account-usage-quota')).toContainText('100');
            hub.usedBytes = 50 * 1048576;
            await T(page, 'account-usage-refresh').click();
            await expect(T(page, 'account-usage-used')).toContainText('50.0 MB');
        });

        test('T22 T23 T24 T25 T26 公開URLのユーザー名を、欄を開いて変える・間違いは欄の下に出る', async ({ page }) => {
            await start(page, { before: () => page.route(`${HUB_BASE}/username`, (r) => {
                const username = JSON.parse(r.request().postData() || '{}').username;
                return username === 'bad_name' ? r.fulfill({ status: 400, json: { error: 'ユーザー名に使用できない文字が含まれています。' } })
                    : r.fulfill({ json: { username, bookshelfBase: `https://bookshelf.asayake.org/${username}/` } });
            }) });
            await open(page, 'account');
            await expect(T(page, 'account-username-current')).toContainText('bookshelf.asayake.org/hahero/');
            await expect(T(page, 'account-username-form')).toBeHidden();
            await T(page, 'account-username-edit').click();
            await expect(T(page, 'account-username-form')).toContainText('半角英数字とハイフン、3〜30文字');
            await T(page, 'account-username-input').fill('bad_name');
            await T(page, 'account-username-save').click();
            await expect(T(page, 'account-username-error')).toHaveText('ユーザー名に使用できない文字が含まれています。');
            await T(page, 'account-username-input').fill('taro-books');
            await T(page, 'account-username-save').click();
            await expect(T(page, 'account-username-form')).toBeHidden();
            await expect(T(page, 'account-username-current')).toContainText('bookshelf.asayake.org/taro-books/');
        });

        for (const [no, id, plan] of [['T34', 'account-upgrade-yearly', 'yearly'], ['T35', 'account-upgrade-monthly', 'monthly']]) {
            test(`T33 ${no} 無料: Plus の説明と、支払いの画面（模擬）への申し込み`, async ({ page }) => {
                await start(page);
                await open(page, 'account');
                await expect(T(page, 'account-upgrade')).toContainText('保存容量は 3 GB です。');
                await expect(T(page, 'account-upgrade')).toContainText('本人の Amazon アソシエイト ID を設定できます');
                await T(page, id).click();
                await page.waitForURL((u) => u.pathname === '/checkout' && u.searchParams.get('plan') === plan);
            });
        }

        test('T27 T28 T36 Plus: 次の更新日・解約予約・支払いの管理', async ({ page }) => {
            await start(page, { st: { ...plusStateForTest('yearly'), cancelAtPeriodEnd: true } });
            await open(page, 'account');
            await expect(T(page, 'account-plan-detail')).toContainText('次の更新日');
            await expect(T(page, 'account-plan-period')).toHaveText(/\d{4}年\d{1,2}月\d{1,2}日/);
            await expect(row(page, '解約予約済')).toBeVisible();
            await expect(T(page, 'account-upgrade')).toBeHidden();
            await T(page, 'account-manage-billing').click();
            await page.waitForURL((u) => u.pathname === '/portal');
        });

        for (const [no, name, st, contact] of [
            ['T29 T32', '運営が付与した Plus プラン', { plan: 'plus', billingManaged: false, planSource: 'comp' }, true],
            ['T30 T32', '支払い情報を確認できません', { plan: 'plus', billingManaged: false, planSource: 'stale' }, true],
            ['T31', '支払いを確認できません', { ...plusStateForTest(), subStatus: 'past_due' }, false],
        ]) {
            test(`${no} Plus の知らせ「${name}」`, async ({ page }) => {
                await start(page, { st });
                await open(page, 'account');
                await expect(row(page, name)).toBeVisible();
                if (contact) await expect(row(page, name).getByRole('link', { name: '問い合わせ' })).toHaveAttribute('href', /^mailto:/);
                else await expect(row(page, name)).toContainText('「支払いの管理」で支払い方法を更新してください。');
            });
        }

        test('T37 T69 ログアウトすると、接続が消えてアカウントの節に残る', async ({ page }) => {
            await start(page, { login: 'local' });
            await open(page, 'account');
            await T(page, 'account-logout-btn').click();
            await dialogOk(page);
            await expect(page.locator('.toast', { hasText: 'ログアウトしました。' })).toBeVisible({ timeout: 10_000 });
            await expect(T(page, 'account-disconnected')).toBeVisible();
            expect(((await storedSync(page)).hub || {}).key || null).toBeNull();
        });

        test('T38 T39 規約・ポリシーの一覧と、アカウントを削除する前の確かめ', async ({ page }) => {
            await start(page);
            await open(page, 'account');
            await expect(row(page, '規約・ポリシーの一覧')).toHaveAttribute('href', 'legal/index.html');
            await T(page, 'account-delete-btn').click();
            await expect(page.locator('.cfm-overlay')).toBeVisible();
            await page.keyboard.press('Escape');
            await expect(page.locator('.cfm-overlay')).toBeHidden();
            expect(hub.deleted).toBe(false);
        });

        // ===== 同期 =====
        test('T40 T41 T70 T74 ログイン中: 保存先・保存状態・ログイン中のアカウントの行と、全データの書き出し', async ({ page }) => {
            await start(page);
            await open(page, 'sync');
            await expect(T(page, 'sync-method-select')).toHaveValue('hub');
            await expect(T(page, 'sync-method-select').locator('option')).toHaveText([/Asayake アカウント/, /この端末のフォルダ/, /GitHub/]);
            await expect(T(page, 'obsidian-sync-status')).toHaveText(/保存済 \d{1,2}:\d{2}/);
            await expect(T(page, 'sync-section')).not.toContainText('使用中です');
            await expect(T(page, 'hub-connected-email')).toHaveText(MAIL);
            const [dl] = await Promise.all([page.waitForEvent('download'), T(page, 'export-unified').click()]);
            expect(dl.suggestedFilename()).toContain('library');
        });

        test('T42 保存に失敗した時の［再試行］', async ({ page }) => {
            await start(page, { before: () => shortenSyncRetryForTest(page, [100, 100, 100]) });
            hub.failWrites = true;
            await addBook(page);
            await open(page, 'sync');
            await expect(T(page, 'sync-state-desc')).toContainText('保存できませんでした', { timeout: 15_000 });
            hub.failWrites = false;
            await T(page, 'sync-state-row').getByRole('button', { name: '再試行' }).click();
            await expect(T(page, 'obsidian-sync-status')).toHaveText(/保存済 \d{1,2}:\d{2}/, { timeout: 15_000 });
        });

        test('T43 この端末と保存先が食い違った時の［使用するデータを選択］', async ({ page }) => {
            await start(page);
            for (const [p, f] of hub.files) if (/^private\/.+\.json$/.test(p)) hub.files.set(p, { content: f.content.replace(/\}\s*$/, ',"other":1}'), etag: `"other-${p.length}"` });
            await addBook(page);
            const dlg = T(page, 'sync-conflict-dialog');
            await expect(dlg).toBeVisible({ timeout: 15_000 });
            await page.keyboard.press('Escape');
            await expect(dlg).toBeHidden();
            await open(page, 'sync');
            await expect(T(page, 'sync-state-desc')).toContainText('この端末のデータと保存先のデータが一致していません');
            if (phone) { // 上に「保存を止めました」の帯が出ている間も、下のメニューは隠れず押せる
                const nav = await page.locator('#mobile-bottom-nav').boundingBox();
                const m = await modal(page).boundingBox();
                expect(m.y + m.height).toBeLessThanOrEqual(nav.y + 1);
            }
            await T(page, 'sync-state-row').getByRole('button', { name: '使用するデータを選択' }).click();
            await expect(dlg).toBeVisible();
        });

        test('T44 保存先を読み込めなかった時の［再試行］', async ({ page }) => {
            let down = true;
            await start(page, { before: () => page.route(`${HUB_BASE}/data/**`, (r) => (down ? r.fulfill({ status: 500, json: { error: 'x' } }) : r.fallback())) });
            await open(page, 'sync');
            await expect(T(page, 'sync-state-desc')).toContainText('保存先のデータを読み込めませんでした', { timeout: 15_000 });
            down = false;
            await T(page, 'sync-state-row').getByRole('button', { name: '再試行' }).click();
            await expect(T(page, 'sync-state-desc')).not.toContainText('読み込めませんでした', { timeout: 15_000 });
        });

        test('T45 T46 この端末のフォルダを選ぶ', async ({ page, browserName }) => {
            test.skip(browserName === 'webkit', 'この端末のフォルダは PC の Chrome・Edge だけ (ADR-046)');
            await start(page, { login: null, before: () => stubFolderPickerForTest(page, 'settings-1113') });
            await open(page, 'sync');
            await expect(T(page, 'sync-method-select')).toHaveValue('local');
            await expect(T(page, 'obsidian-sync-path')).toHaveText('未選択');
            await T(page, 'obsidian-sync-btn').click();
            await expect(T(page, 'obsidian-sync-path')).toContainText('settings-1113', { timeout: 15_000 });
        });

        test('T47 T48 T49 T50 T51 GitHub の接続: コード・コピー・認証ページ・中止', async ({ page, context, browserName }) => {
            const gh = createMockGitHubForTest();
            if (browserName !== 'webkit') await context.grantPermissions(['clipboard-read', 'clipboard-write']);
            await start(page, { login: null, before: async () => { await mockGitHubForTest(page, gh); await mockGitHubConnectForTest(page, gh, { userCode: 'GATE-1113' }); } });
            await open(page, 'sync');
            await T(page, 'sync-method-select').selectOption('github');
            await T(page, 'github-connect-btn').click();
            await expect(T(page, 'github-user-code')).toHaveText('GATE-1113');
            await expect(T(page, 'github-auth-pending-status')).toContainText('承認待ち');
            await expect(T(page, 'github-verification-link')).toHaveAttribute('href', 'https://github.com/login/device');
            await T(page, 'github-copy-code-btn').click();
            if (browserName !== 'webkit') await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe('GATE-1113');
            await T(page, 'github-cancel-auth-btn').click();
            await expect(T(page, 'github-auth-pending')).toBeHidden();
            await expect(T(page, 'github-connect-btn')).toBeVisible();
        });

        // GitHub に接続済みの端末 (保存先はまだ端末)
        async function startGitHub(page, gh) {
            await start(page, { login: null, before: async () => {
                await mockGitHubForTest(page, gh);
                await mockGitHubConnectForTest(page, gh);
                await page.addInitScript(([token, login]) => {
                    if (sessionStorage.getItem('s1113gh')) return;
                    sessionStorage.setItem('s1113gh', '1');
                    localStorage.setItem('bookshelf_sync', JSON.stringify({ method: 'local', methodChosen: true, github: { token, login } }));
                }, [gh.token, gh.login]);
            } });
            await open(page, 'sync');
            await T(page, 'sync-method-select').selectOption('github');
            await expect(T(page, 'github-auth-connected')).toBeVisible();
        }

        test('T52 T56 T57 T58 T59 T60 T61 T62 T63 T64 T65 GitHub: リポジトリ・ブランチ・フォルダを選んで保存先にする', async ({ page }) => {
            const gh = createMockGitHubForTest();
            seedGitHubDataForTest(gh);
            await startGitHub(page, gh);
            await expect(T(page, 'github-auth-connected')).toContainText('taro で接続中');
            await expect(T(page, 'github-save-repo-btn')).toHaveAttribute('aria-disabled', 'true');
            const before = gh.requests.length;
            await T(page, 'github-reload-repos-btn').click();
            await expect.poll(() => gh.requests.slice(before).some((r) => /repositories/.test(r.path))).toBe(true);
            await T(page, 'github-repo-select').selectOption('taro/my-book-backup');
            await expect(T(page, 'github-branch-select')).toHaveValue('main');
            await expect(T(page, 'github-base-path-now')).toHaveText('最上位の階層');
            await T(page, 'github-basepath-browse-btn').click();
            const box = T(page, 'github-basepath-browser');
            await box.getByRole('button', { name: 'private' }).click();
            await expect(T(page, 'basepath-current')).toContainText('private');
            await T(page, 'basepath-up-btn').click();
            await expect(box.getByRole('button', { name: 'private' })).toBeVisible();
            await box.getByRole('button', { name: 'private' }).click();
            await expect(T(page, 'basepath-current')).toContainText('private');
            await T(page, 'basepath-apply-btn').click();
            await expect(T(page, 'github-base-path-now')).toContainText('private');
            await T(page, 'github-basepath-browse-btn').click();
            await T(page, 'github-base-path').fill('my-books');
            await T(page, 'basepath-apply-btn').click();
            await expect(T(page, 'github-base-path-now')).toContainText('my-books');
            await expect(T(page, 'github-status')).toContainText('保存先が GitHub に変わります');
            await T(page, 'github-save-repo-btn').click();
            await expect.poll(async () => { const c = await storedSync(page).catch(() => ({})); return [c.method, c.github && c.github.repo, c.github && c.github.basePath]; }, { timeout: 15_000 }).toEqual(['github', 'my-book-backup', 'my-books']);
        });

        test('T53 GitHub の切断', async ({ page }) => {
            const gh = createMockGitHubForTest();
            await startGitHub(page, gh);
            await T(page, 'github-disconnect-btn').click();
            if (await page.locator('.cfm-overlay').isVisible()) await dialogOk(page);
            await expect.poll(async () => { const c = await storedSync(page).catch(() => ({ github: { token: 'x' } })); return (c.github || {}).token || null; }).toBeNull();
        });

        test('T54 T55 GitHub: 使えるリポジトリが無い時の［GitHub で選択］と［再読み込み］', async ({ page }) => {
            const gh = createMockGitHubForTest();
            let none = true;
            await page.route('https://api.github.com/user/installations**', (r) => (none ? r.fulfill({ json: { total_count: 0, installations: [] } }) : r.fallback()));
            await startGitHub(page, gh);
            await expect(T(page, 'github-install-prompt')).toBeVisible();
            await expect(T(page, 'github-install-link')).toHaveAttribute('href', /^https:\/\/github\.com\/apps\//);
            none = false;
            await T(page, 'github-reload-after-install-btn').click();
            await expect(T(page, 'github-install-prompt')).toBeHidden();
            await expect(T(page, 'github-repo-select').locator('option', { hasText: 'my-book-backup' })).toHaveCount(1);
        });

        test('T67 未ログイン: 同期の「ログイン」の行からアカウントの節へ移る', async ({ page }) => {
            await start(page, { login: null });
            await open(page, 'sync');
            await T(page, 'sync-method-select').selectOption('hub');
            await T(page, 'hub-goto-account').click();
            await expect(T(page, 'account-section')).toHaveClass(/pane-active/);
        });

        test('T73 ログイン済みで保存先が端末の時、［変更を適用］で保存先を Asayake アカウントにする', async ({ page }) => {
            await start(page, { login: 'local' });
            await open(page, 'sync');
            await T(page, 'sync-method-select').selectOption('hub');
            await expect(T(page, 'hub-use-row')).toContainText('保存先を Asayake アカウントに変更');
            await T(page, 'hub-use-btn').click();
            if (await page.locator('.cfm-overlay').isVisible()) await dialogOk(page);
            await expect.poll(async () => (await storedSync(page).catch(() => ({}))).method, { timeout: 15_000 }).toBe('hub');
        });

        // ===== 蔵書・Kindle・読書ノート・表示 =====
        for (const [no, id, target] of [['T75', 'import-kindle', '#import-modal'], ['T76', 'add-book-manually', '#add-book-modal'], ['T77', 'show-exclusions', '#exclusions-modal']]) {
            test(`${no} 蔵書の行 #${id} が、その画面を開く`, async ({ page }) => {
                await start(page);
                await open(page, 'library');
                await T(page, id).click();
                await expect(page.locator(target)).toBeVisible();
            });
        }

        test('T78 T91 エディタと「Kindleで読む」の起動先は、読み直しても残る', async ({ page }) => {
            await start(page, { login: 'local' });
            await open(page, 'longmemo');
            await T(page, 'setting-kindle-open-with').selectOption('app');
            await T(page, 'book-memo-open-with').selectOption('system');
            await page.reload();
            await waitForAppLoaded(page);
            await expect(T(page, 'longmemo-section')).toHaveClass(/pane-active/);
            await expect(T(page, 'setting-kindle-open-with')).toHaveValue('app');
            await expect(T(page, 'book-memo-open-with')).toHaveValue('system');
        });

        test('T79 読書ノートのテンプレートの行が、管理の画面を開く', async ({ page }) => {
            await start(page);
            await open(page, 'longmemo');
            await expect(T(page, 'longmemo-tpl-open')).toBeVisible({ timeout: 15_000 });
            await T(page, 'longmemo-tpl-open').click();
            await expect(T(page, 'book-memo-tpl-page')).toBeVisible();
        });

        test('T80 T81 T82 T90 表示の選びと切り替えは、読み直しても残る', async ({ page }) => {
            await start(page, { login: 'local' });
            await open(page, 'display');
            const overlay = T(page, 'setting-star-overlay');
            const was = await overlay.isChecked();
            await T(page, 'setting-default-view').selectOption('list');
            await row(page, '星評価を表紙に重ねて表示').click(); // 星評価を「非表示」にすると、この行は出ない (イシュー#1147)
            await T(page, 'setting-star-visibility').selectOption('hidden');
            await T(page, 'setting-memo-visibility').selectOption('hidden');
            await page.reload();
            await waitForAppLoaded(page);
            await expect(T(page, 'display-section')).toHaveClass(/pane-active/);
            await expect(T(page, 'setting-default-view')).toHaveValue('list');
            await expect(T(page, 'setting-star-visibility')).toHaveValue('hidden');
            await expect(T(page, 'setting-memo-visibility')).toHaveValue('hidden');
            expect(await overlay.isChecked()).toBe(!was);
        });

        test('T83 T84 T85 T86 T87 T88 T89 絞り込みの対象項目を外すと、本棚の絞り込みから消える', async ({ page }) => {
            await start(page);
            const items = [['kindle', 'Kindle区分'], ['read', '読了・未読'], ['memo', 'ひとこと・読書ノート'], ['source', '登録方法'], ['shelf', '本棚への所属'], ['acquired', '購入日'], ['highlight', 'ハイライト']];
            await open(page, 'display');
            const box = T(page, 'setting-filter-items');
            await expect(box.locator('input[data-filter-item="highlight"]')).toHaveCount(1, { timeout: 15_000 });
            for (const [id, label] of items) {
                const r = box.locator('label.ui-row', { has: page.locator(`input[data-filter-item="${id}"]`) });
                await expect(r.locator('.ui-row-name')).toHaveText(label);
                await expect(r.locator('input')).toBeChecked();
            }
            const inFilter = async () => {
                await page.goto('index.html#/bookshelf/all');
                await expect(modal(page)).toBeHidden();
                await T(page, 'toggle-filter').click();
                const names = (await page.locator('.fp-section-title:visible').allInnerTexts()).join('／');
                await page.keyboard.press('Escape');
                return names;
            };
            const before = await inFilter();
            for (const [, label] of items) expect(before).toContain(label);
            await open(page, 'display');
            for (const [id] of items) await box.locator('label.ui-row', { has: page.locator(`input[data-filter-item="${id}"]`) }).click();
            const after = await inFilter();
            for (const [, label] of items) expect(after).not.toContain(label);
        });

        // ===== アプリ情報・ヘルプ・開発資料 =====
        test('T92 T93 T94 T95 T96 T97 T99 T100 T101 T102 アプリ情報の行', async ({ page }) => {
            await start(page, { login: null });
            await open(page, 'about');
            await expect(row(page, '作者')).toContainText('hahero');
            await expect(row(page, 'バージョン')).toContainText(/v\d+\.\d+\.\d+/);
            await expect(row(page, 'アフィリエイト開示')).toContainText('アソシエイト');
            await expect(row(page, '利用規約')).toHaveAttribute('href', 'legal/terms.html');
            await expect(row(page, 'プライバシーポリシー')).toHaveAttribute('href', 'legal/privacy.html');
            await expect(row(page, '特定商取引法に基づく表記')).toHaveAttribute('href', 'legal/tokushoho.html');
            await expect(row(page, '派生元のソフトウェア')).toHaveAttribute('href', /^https:\/\/github\.com\/karaage0703\//);
            await expect(row(page, 'お問い合わせ')).toHaveAttribute('href', /^mailto:/);
            await expect(modal(page)).not.toContainText('1段ずつ');
            await expect(T(page, 'setting-err-report-on')).toBeChecked();
            await row(page, 'エラー情報を運営に送信').click();
            await expect(T(page, 'setting-err-report-on')).not.toBeChecked();
            expect(await page.evaluate(() => localStorage.getItem('bookshelf_errReportOff'))).toBe('1');
        });

        test('T98 T113 T114 T115 T116 T117 ヘルプ・開発資料: 行き先の在る3行だけが出る', async ({ page }) => {
            await start(page, { login: null });
            await open(page, 'guide');
            await expect(row(page, '記事の作成・公開方法')).toHaveAttribute('href', /\/about\/writing$/);
            await expect(row(page, 'プラグイン開発ガイド')).toHaveAttribute('href', /docs\/plugin-dev\.md$/);
            await expect(T(page, 'guide-link-github')).toHaveAttribute('href', /github\.com\/hahero-asayake\/bookshelf$/);
            // 行き先のページがまだ無い2行は出さない (#1094 で足す)
            await expect(T(page, 'guide-section').getByText('Asayake のサービス概要')).toHaveCount(0);
            await expect(T(page, 'guide-section').getByText('Asayake Bookshelf の使用方法')).toHaveCount(0);
        });

        // ===== 管理者 =====
        test('T10 T103 T104 T105 T106 T107 T108 T109 T110 T111 T112 管理者: プランの手動変更と通報の審査', async ({ page }) => {
            const calls = [];
            await start(page, { login: 'local', before: async () => {
                await page.route(`${HUB_BASE}/usage`, (r) => r.fulfill({ json: { plan: 'free', usedBytes: 0, quotaBytes: 104857600, isAdmin: true } }));
                await page.route(`${HUB_BASE}/admin/**`, (r) => {
                    const path = new URL(r.request().url()).pathname;
                    const body = r.request().postData() ? JSON.parse(r.request().postData()) : null;
                    calls.push([path, body]);
                    if (path === '/admin/reports') return r.fulfill({ json: { reports: [{ articleId: 'a1', title: '見本の記事', url: 'https://bookshelf.asayake.org/hahero/a1/', categories: { spam: 2 }, count: 2, reportIds: ['r1', 'r2'] }], hidden: [{ articleId: 'a2', title: '除外中の記事', url: 'https://bookshelf.asayake.org/hahero/a2/' }] } });
                    if (path === '/admin/plan') return r.fulfill({ json: { ok: true, email: body.email, plan: body.resetBilling ? 'free' : body.plan, reset: !!body.resetBilling } });
                    return r.fulfill({ json: { ok: true } });
                });
            } });
            await openList(page);
            await expect(cat(page, 'admin').locator('.settings-cat-tt')).toHaveText('管理者', { timeout: 10_000 });
            await open(page, 'admin');
            for (const [id, want] of [['account-admin-plus', { plan: 'plus' }], ['account-admin-free', { plan: 'free' }], ['account-admin-reset', { resetBilling: true }]]) {
                await T(page, 'account-admin-email').fill('mihon@example.com');
                await T(page, id).click();
                if (await page.locator('.cfm-overlay').isVisible()) await dialogOk(page);
                await expect.poll(() => calls.filter(([p]) => p === '/admin/plan').at(-1)?.[1]).toMatchObject({ email: 'mihon@example.com', ...want });
                await expect(T(page, 'account-admin-result')).toContainText('mihon@example.com');
            }
            const loads = () => calls.filter(([p]) => p === '/admin/reports').length;
            const n = loads();
            await T(page, 'report-review-refresh').click();
            await expect.poll(loads).toBeGreaterThan(n);
            const box = T(page, 'account-admin-reports');
            await expect(box.getByRole('link', { name: '見本の記事' })).toHaveAttribute('href', 'https://bookshelf.asayake.org/hahero/a1/');
            for (const [name, path] of [['通報を却下', /^\/admin\/reports\/.+\/dismiss$/], ['公開記事の一覧から除外', /^\/admin\/articles\/a1\/hide$/], ['公開記事の一覧に復帰', /^\/admin\/articles\/a2\/restore$/]]) {
                await box.getByRole('button', { name }).first().click();
                await page.waitForTimeout(200);
                if (await page.locator('.cfm-overlay').isVisible()) await dialogOk(page);
                await expect.poll(() => calls.some(([p]) => path.test(p))).toBe(true);
            }
        });

        // ===== 戻り方・読み直し (設計書24 の I の R1・R4・X12) =====
        const faces = (page) => page.evaluate(() => ((history.state && history.state.nav && history.state.nav.faces) || []).map((f) => f.id));

        test('読み直し: 設定を開いたまま読み直すと同じ節に残り、戻ると元の画面へ着く', async ({ page }) => {
            await start(page, { hash: '#/bookshelf/all' });
            await open(page, 'display');
            await page.reload();
            await waitForAppLoaded(page);
            await expect(T(page, 'display-section')).toBeVisible();
            if (phone) { await page.goBack(); await expect(cat(page, 'display')).toBeVisible(); await expect(T(page, 'display-section')).toBeHidden(); }
            await page.goBack();
            await expect(modal(page)).toBeHidden();
            await expect.poll(() => page.url()).toMatch(/#\/bookshelf\/all$/);
            await expect(page.locator('#bookshelf .book-item').first()).toBeVisible();
        });

        if (phone) {
            for (const how of ['「←」', 'ブラウザの戻る']) {
                const back = (page) => (how === '「←」' ? T(page, 'settings-back').click() : page.goBack());
                test(`戻り方: 本棚から節へ直に入った時、${how}で設定ごと閉じて本棚へ戻る (読み直した後も同じ)`, async ({ page }) => {
                    await start(page, { hash: '#/bookshelf/all' });
                    for (const reload of [false, true]) {
                        await T(page, 'toggle-filter').click();
                        await page.locator('#filter-items-open').click();
                        await expect(T(page, 'display-section')).toBeVisible();
                        if (reload) { await page.reload(); await waitForAppLoaded(page); await expect(T(page, 'display-section')).toBeVisible(); }
                        await back(page);
                        await expect(modal(page)).toBeHidden();
                        await expect.poll(() => page.url()).toMatch(/#\/bookshelf\/all$/);
                        expect(await faces(page)).toEqual([]);
                    }
                });
            }

            test('戻り方: 設定の URL を直に開いて前の画面が無い時、節の「←」は一覧へ戻る', async ({ page }) => {
                await start(page, { hash: '#/settings' });
                await cat(page, 'display').click();
                await T(page, 'settings-back').click();
                await expect(cat(page, 'display')).toBeVisible();
                await expect(modal(page)).toBeVisible();
            });

            test('下のメニュー: 節のページで「設定」を押すと一覧へ戻り、履歴の段が残らない', async ({ page }) => {
                await start(page);
                await open(page, 'display');
                expect(await faces(page)).toEqual(['settings-modal', 'settings-cat']);
                await page.locator('[data-mobile-nav="settings"]').click();
                await expect(cat(page, 'display')).toBeVisible();
                await expect.poll(() => faces(page)).toEqual(['settings-modal']);
                await page.goBack();
                await expect(modal(page)).toBeHidden();
            });

            test('下のメニュー: ホーム・検索・本棚 (引き出しは設定の上に出て、外を押すと引き出しだけ閉じる)', async ({ page }) => {
                await start(page, { hash: '#/bookshelf/all' });
                await open(page, 'display');
                await page.locator('[data-mobile-nav="shelves"]').click();
                await expect(page.locator('body')).toHaveClass(/drawer-open/);
                await page.waitForTimeout(400);
                const hit = (x, y) => page.evaluate(([a, b]) => { const e = document.elementFromPoint(a, b); return e && e.closest('#app-sidebar, #mobile-scrim, #settings-modal')?.id; }, [x, y]);
                expect(await hit(60, 300)).toBe('app-sidebar');
                expect(await hit(375, 300)).toBe('mobile-scrim');
                await page.mouse.click(375, 300);
                await expect(page.locator('body')).not.toHaveClass(/drawer-open/);
                await expect(T(page, 'display-section')).toBeVisible();
                await page.locator('[data-mobile-nav="search"]').click();
                await expect(page.locator('#command-palette')).toBeVisible();
                await page.keyboard.press('Escape');
                await expect(page.locator('#command-palette')).toBeHidden();
                await expect(T(page, 'display-section')).toBeVisible();
                await page.locator('[data-mobile-nav="home"]').click();
                await expect(modal(page)).toBeHidden();
                await expect(page.locator('body')).toHaveClass(/app-view-main/);
            });

            test('下のメニュー: 設定の中身と重ならず、小窓を開いている間は小窓が前に出る', async ({ page }) => {
                await start(page);
                await open(page, 'account');
                const nav = await page.locator('#mobile-bottom-nav').boundingBox();
                const body = await page.locator('.settings-modal-content').boundingBox();
                expect(body.y + body.height).toBeLessThanOrEqual(nav.y + 1);
                await T(page, 'account-logout-btn').click();
                await expect(page.locator('.cfm-overlay')).toBeVisible();
                const top = await page.evaluate(([x, y]) => !!document.elementFromPoint(x, y)?.closest('.cfm-overlay'), [nav.x + 40, nav.y + 20]);
                expect(top).toBe(true);
            });
        }
    });
}
