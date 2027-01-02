// クリティカルパス台本 (シナリオ通し)
//  初回訪問 → 取込 (貼り付け) → リロード耐性 → 評価 → 公開プレビュー → ハブ接続 → 課金 → Plus 反映 → 退会
//  ハブ API (usage / billing / account) は route モック。意地悪ステップ (二度押し・リロード) を混ぜる。
//  ローンチ判定: この1本が緑 = 主要導線が通しで壊れていない。
import { test, expect } from './helpers/test-base.js';
import { canvas, addBlock, closeArtSheet, openArtPreview as openPreview, enterArtEdit } from './helpers/art-editor.js';
import { openSettingsByClick } from './helpers/settings.js';
import { mockSyncReady } from './helpers/sync.js';
import { shelfEditor, leaveShelves } from './helpers/shelves-page.js';
import { openImportData, expectAllPicked } from './helpers/import.js';

// イシュー#268: 見たまま編集UI。ブロック追加はキャンバス(iframe)の＋→#art-add-sheet (publish-article-editor.spec.js の手本と同じ)。
// 全画面編集(form)中ならヘッダー操作の前に「完了」で編集状態へ戻す
async function leaveForm(page) {
    const done = page.locator('#art-fs-done');
    if (await done.isVisible()) await done.click();
}
// 公開パネルは編集状態のヘッダー #art-publish-header から開く
async function openPublishPanel(page) {
    await leaveForm(page);
    await enterArtEdit(page);
    await page.click('#art-publish-header');
}
// プレビューは記事メニュー ⋯ →「表示幅を切り替えて見る」(保存前の新規記事は⋯が出ないので直接呼ぶ)
// openPreview本体はU9 G3-3(イシュー#553)でtests/e2e/helpers/art-editor.jsのopenArtPreviewへ集約した(ロジック不変)。

// js/screens/import.js _detectImportDevice() の UA 規則の写し (取込画面は幅でなく UA で PC/スマホを分ける・イシュー#593)
async function isPhoneUA(page) {
    return page.evaluate(() => {
        const ua = navigator.userAgent || '';
        return /iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1) || /Android/.test(ua);
    });
}

const HUB = 'https://mockhub.test';
const MB = 1024 * 1024;

const PASTE_JSON = JSON.stringify([
    { title: '旅の本', authors: '著者X', acquiredTime: 1700000000000, readStatus: 'UNKNOWN', asin: 'B0JOURNEY1', productImage: '' },
    { title: '山の本', authors: '著者Y', acquiredTime: 1700000001000, readStatus: 'READ', asin: 'B0JOURNEY2', productImage: '' }
]);

test('クリティカルパス: 初回→取込→公開→課金→退会 が通しで成立する', async ({ page }) => {
    test.setTimeout(120_000);
    const errors = [];
    page.on('console', (msg) => { if (msg.type() === 'error') errors.push(msg.text()); });
    page.on('pageerror', (err) => errors.push(String(err)));
    // ネイティブ confirm (退会) は常に OK。
    // // CHAR→U5: confirm() が confirmDialog (DOM・Promise) になったため page.on('dialog') は発火しない。
    // このシナリオでconfirmが出るのは退会(アカウント削除)の1か所だけなので、MutationObserverで
    // ページ全体を監視せず、クリック後に出る.cfm-okを明示的に押す(他ファイルのreimport-diff・
    // bookdetailと同じ方式。about:blank sandboxed警告がMutationObserverのsubtree監視による
    // 干渉だった可能性を検証するため、ここでは使わない)。

    // --- ハブ API モック (plan は課金後に plus へ遷移) ---
    const hubState = { plan: 'free' };
    await page.route(`${HUB}/**`, async (route) => {
        const url = route.request().url();
        const method = route.request().method();
        if (url.includes('/usage')) {
            // 決済完了 (Webhook相当) で billingManaged=true の通常課金 Plus になる想定 → planSource は 'stripe' (イシュー#248)
            return route.fulfill({ json: { plan: hubState.plan, usedBytes: 10 * MB, quotaBytes: (hubState.plan === 'plus' ? 3072 : 100) * MB, billingManaged: hubState.plan === 'plus', planSource: hubState.plan === 'plus' ? 'stripe' : null } });
        }
        if (url.includes('/billing/checkout')) {
            hubState.plan = 'plus';   // 決済完了扱い (Webhook 相当)
            // イシュー#476: Originをhttp://localhost:8000に固定していたため、worktree分離(#413)で
            // ポートが変わる環境(例: PORT=8176)だとlocation.hrefが実際には存在しないサーバーへ
            // 遷移してしまい、billing=success後のプラン反映が一度も起きなかった。page.url()から
            // 動的に取ることでどのポートでも動く形にする。
            return route.fulfill({ json: { url: `${new URL(page.url()).origin}/index.html?billing=success` } });
        }
        if (url.includes('/account') && method === 'DELETE') {
            return route.fulfill({ json: { ok: true, deleted: true } });
        }
        // 公開の状態の口と、管理画面の設定の口 (記事の一覧・送り先の名前が読む)。本物の hub には在る
        if (url.includes('/publish/articles')) return route.fulfill({ json: { autoPublish: true, gate: { username: true, name: true, missing: [] }, articles: [] } });
        if (url.includes('/me/settings')) return route.fulfill({ json: { name: 'テスト太郎' } });
        return route.fulfill({ status: 404, json: {} });
    });

    // --- 起動 (真の初回: ローカル保存なし。ADR-053 で data/ フォールバック撤去済み → 蔵書0で welcome が出る) ---
    await page.addInitScript(() => {
        if (!localStorage.getItem('bs_e2e_journey')) {
            localStorage.setItem('bs_e2e_journey', '1');
            localStorage.setItem('bookshelf_sync', JSON.stringify({ method: 'local' }));
        }
    });
    await page.goto('index.html');
    await page.waitForFunction(() => window.bookshelf && window.bookshelf.userData);

    await test.step('初回訪問: 蔵書0で welcome オンボーディングが表示される (ADR-053 回帰ガード)', async () => {
        await expect(page.locator('#dashboard-welcome')).toBeVisible();
    });
    const baseline = await page.evaluate(() => (window.bookshelf.books || []).length);
    expect(baseline).toBe(0);   // data/ フォールバックが復活したらここで検知

    await test.step('取込: 貼り付け→全選択→確定を二度押ししても重複しない', async () => {
        await page.evaluate(() => window.bookshelf.showImportModal());
        await expect(page.locator('#import-modal')).toHaveClass(/show/);
        if (await isPhoneUA(page)) {
            // スマホ: 手順は出さず案内を出す。「取り込みデータを渡す」は初めから開いている (#1180)
            await expect(page.locator('#import-mobile-note')).toBeVisible();
            await expect(page.locator('#import-lane-pc')).toBeHidden();
            await expect(page.locator('#import-method-data')).toHaveJSProperty('open', true);
        } else {
            await expect(page.locator('#import-lane-pc')).toBeVisible();
            await expect(page.locator('#import-mobile-note')).toBeHidden();
            await expect(page.locator('#import-method-data')).toHaveJSProperty('open', false); // パソコンは畳んで始まる
            await openImportData(page);
        }
        await page.locator('#kindle-paste-input').fill(PASTE_JSON);
        await page.locator('#import-from-paste').click();
        await expect(page.locator('#book-selection')).toBeVisible();
        await expect(page.locator('#book-list .book-selection-item')).toHaveCount(2);
        await expectAllPicked(page); // 届いた時に、新しい本の全部に印が付いている (#1211)
        // 意地悪: 確定ボタンを素早く2回 (二重取込防止)
        const confirmBtn = page.getByRole('button', { name: '選択した本を取り込む' });
        await confirmBtn.click();
        await confirmBtn.click({ timeout: 1000 }).catch(() => {});
        await page.waitForFunction((b) => (window.bookshelf.books || []).length >= b + 2, baseline);
        const count = await page.evaluate(() => window.bookshelf.books.length);
        expect(count).toBe(baseline + 2);   // baseline+4 になったら二重取込
        await page.keyboard.press('Escape');   // 標準操作で閉じる
        await expect(page.locator('#import-modal')).not.toHaveClass(/show/);
    });

    await test.step('意地悪: リロードしても取込結果が残る', async () => {
        await page.reload();
        await page.waitForFunction(() => window.bookshelf && window.bookshelf.userData);
        const count = await page.evaluate(() => (window.bookshelf.books || []).length);
        expect(count).toBe(baseline + 2);
    });

    await test.step('本棚作成: 新しい本棚を作り、取り込んだ本を入れる', async () => {
        await page.evaluate(() => window.bookshelf.showBookshelfForm());
        await expect(shelfEditor(page)).toBeVisible();
        await page.locator('#bookshelf-name').fill('旅の本棚');
        await leaveShelves(page);
        // 本の投入は API で (詳細画面からの操作は standard-ops 側で担保)
        await page.evaluate(() => {
            const bm = window.bookshelf.bookshelfManager;
            const shelf = bm.getBookshelves().find(b => !b.isSpecial);
            for (const b of window.bookshelf.books) bm.addBookToBookshelf(bm._keyOf(shelf), b.asin);
        });
    });

    await test.step('公開: 記事を新規作成→本棚ブロックに本を配置→プレビューを開ける (公開v2 S3)', async () => {
        // LocalFSAdapter は実 dirHandle を持たない (picker 未操作) ため、記事ストアの読み書きだけ
        // メモリ上のマップへ差し替える (公開v2 S3・記事エディタの自動保存を成立させるため)
        await page.evaluate(() => {
            const mem = new Map();
            const adapter = window.bookshelf.storage.adapter;
            adapter.readJSON = async (path) => (mem.has(path) ? JSON.parse(JSON.stringify(mem.get(path))) : null);
            adapter.writeJSON = async (path, data) => { mem.set(path, JSON.parse(JSON.stringify(data))); };
        });
        // イシュー#35: 未接続のまま記事を編集させないガードを追加した。dirHandle を持たない LocalFS の
        // ままなので実際には「未接続」判定になってしまうため、接続済み相当にモックする。
        await mockSyncReady(page, true);
        await page.evaluate(() => { window.HubAuth.renderSignInButton = () => {}; });
        await page.evaluate(() => window.bookshelf.openPublishPagesModal());
        await page.click('#art-new');
        await expect(page.locator('#art-edit-view')).toBeVisible();
        await addBlock(page, 'shelf', 'first');
        await page.locator('#art-drawer-list .art-drawer-item').first().click();
        // イシュー#770 (#759-1): PC でも引き出しは真ん中のシート＝本棚ブロックで開いたままの幕を閉じてから次を押す
        await closeArtSheet(page);
        await expect(page.locator('.art-shelf-item')).toHaveCount(1);
        await openPreview(page);
        await expect(page.locator('#pp-preview-modal')).toHaveClass(/show/);
        // イシュー#160: _renderBlocks がブロック境界でマクロタスクへ yield するようになった
        // (メインスレッド占有中でも進捗表示がpaintされる保険実装) ため、モーダル表示直後は
        // まだ生成中の可能性がある。イシュー#161で進捗表示をiframe srcdoc非依存(親DOM
        // #pp-preview-progress)へ変更したため、完了判定もそちらのhiddenを見る。
        await expect.poll(() => page.evaluate(() => document.getElementById('pp-preview-progress')?.hidden ?? true))
            .toBe(true);
        const srcdoc = await page.evaluate(() => document.getElementById('pp-preview-frame').srcdoc);
        expect(srcdoc).not.toContain('生成できませんでした');
        expect(srcdoc).not.toContain('プレビュー失敗');
        expect(srcdoc).toContain('legal/terms.html');       // フッター法務リンク (WP-B5)
        expect(srcdoc).toContain('このページを通報');
        await page.keyboard.press('Escape');
    });

    await test.step('ハブ接続 (キャッシュ注入) → 無料プラン表示', async () => {
        await page.evaluate(([hub]) => {
            const cfg = JSON.parse(localStorage.getItem('bookshelf_sync'));
            cfg.hub = { key: 'hk_journey', apiBase: hub, email: 'journey@example.com', plan: 'free', usedBytes: 10 * 1048576, quotaBytes: 100 * 1048576 };
            localStorage.setItem('bookshelf_sync', JSON.stringify(cfg));
        }, [HUB]);
        await page.reload();
        await page.waitForFunction(() => window.bookshelf && window.bookshelf.userData);
        await expect(page.locator('#sidebar-account-plan')).toHaveText('無料');
    });

    await test.step('課金: アップグレード→決済戻り→Plus 反映 (指数バックオフ)', async () => {
        await page.evaluate(() => { window.HubAuth.renderSignInButton = () => {}; });
        await openSettingsByClick(page, 'account-section');
        const yearly = page.locator('#account-upgrade-yearly');
        await expect(yearly).toBeVisible();
        await Promise.all([
            page.waitForURL(/billing=success/),
            yearly.click()
        ]);
        await page.waitForFunction(() => window.bookshelf && window.bookshelf.userData);
        // WP-B4: 最初のリトライ (2 秒) で /usage が plus を返し、チップが Plus になる
        await expect(page.locator('#sidebar-account-plan')).toHaveText('Plus', { timeout: 10_000 });
    });

    await test.step('退会: アカウント削除→接続情報が消えてログイン表示に戻る', async () => {
        await page.evaluate(() => { window.HubAuth.renderSignInButton = () => {}; });
        await openSettingsByClick(page, 'account-section');
        await page.locator('#account-delete-btn').click();
        await page.locator('.cfm-overlay .cfm-ok').click();
        // DELETE 成功 → HubAuth.disconnect() が接続情報を消して reload する
        await page.waitForFunction(
            () => !((JSON.parse(localStorage.getItem('bookshelf_sync') || '{}').hub || {}).key),
            null, { timeout: 20_000 }
        );
        await page.waitForFunction(() => window.bookshelf && window.bookshelf.userData, null, { timeout: 15_000 });
        await expect(page.locator('#sidebar-account-label')).toHaveText('ログイン');
    });

    // 通し中に console エラーゼロ (GIS は tests/e2e/helpers/test-base.js で遮断済み。
    // net::ERR は Amazon 連携ボタン等オフライン環境依存の要因のみ除外)
    expect(errors.filter(e => !/net::ERR/.test(e))).toEqual([]);
});
