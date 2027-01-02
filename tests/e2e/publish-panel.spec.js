// 記事エディタの公開パネル (イシュー#230): 公開前チェック / 公開先 / タグ / 広告 と、ヘッダー1行の ⋯ メニュー。
// 記事ストアはメモリ差し替え (publish-article-editor.spec.js の bootApp と同じ型)。公開先・プラン・GitHub 連携は
// localStorage の bookshelf_sync、自分のタグは userData.settings.affiliateId で与え、画面の実操作で確かめる。
import { test, expect } from './helpers/test-base.js';
import { canvas, addBlock, closeArtSheet, flushArtSave, getArtDraft, openArtPreview as openPreview, openPublishTargetEdit, enterArtEdit, fillArtTitle, openArtAdChoice } from './helpers/art-editor.js';
import { mockSyncReady } from './helpers/sync.js';
import { READS_ADMIN_URL } from './helpers/gate-hub.js';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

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

const here = dirname(fileURLToPath(import.meta.url));
const fixtureUserData = JSON.parse(readFileSync(join(here, '../fixtures/fixture-userdata.json'), 'utf-8'));
const fixtureLibrary = readFileSync(join(here, '../fixtures/fixture-library.json'), 'utf-8');

async function boot(page, { target = 'hub', plan = 'free', github = false, affiliateId = '' } = {}) {
    const errors = [];
    // github 連携済みを模すダミー token では、起動時の GitHub API 照会に下の route が 401 を返す (外へは出さない・
    // 画面の不具合ではない)。その場合だけリソース読み込み失敗を除外する
    page.on('console', (msg) => {
        if (msg.type() !== 'error') return;
        if (github && /Failed to load resource/.test(msg.text())) return;
        errors.push(msg.text());
    });
    page.on('pageerror', (err) => errors.push(String(err)));
    const userData = JSON.parse(JSON.stringify(fixtureUserData));
    userData.settings = { ...(userData.settings || {}), affiliateId, publicDisplayName: 'テスト太郎' };
    const sync = {
        method: 'local',
        hub: { key: 'hk_test', apiBase: 'https://hub.example.test', plan, username: 'tester' },
        publish: { target },
        ...(github ? { github: { token: 'gho_test' } } : {}),
    };
    // 起動時にプランを取り直す (イシュー#604) ので、/usage は入れた接続情報と同じ中身を返す (実ハブへ出さない)
    await page.route('https://hub.example.test/usage', (route) => route.fulfill({ json: sync.hub }));
    // 「仕上げとpush」と「送り先の設定」を開くと、管理画面で決めた名前を読む (イシュー#1137)
    await page.route('https://hub.example.test/me/settings', (route) => route.fulfill({ json: { name: 'テスト太郎' } }));
    // 設定の同期欄は token があると GitHub App の入れ先を照会する (js/screens/settings.js _fetchAccessibleRepos)。
    // 本物の GitHub へは出さず、ダミー token に本物が返すのと同じ 401 を返す (イシュー#647・画面の経路は変えない)
    if (github) {
        await page.route('https://api.github.com/**', (route) => route.fulfill({
            status: 401,
            json: { message: 'Bad credentials', documentation_url: 'https://docs.github.com/rest', status: '401' },
        }));
    }
    await page.addInitScript(([u, l, s]) => {
        localStorage.setItem('virtualBookshelf_userData', u);
        localStorage.setItem('virtualBookshelf_library', l);
        localStorage.setItem('bookshelf_sync', s);
    }, [JSON.stringify(userData), fixtureLibrary, JSON.stringify(sync)]);
    await page.goto('index.html');
    await page.waitForFunction(() => window.bookshelf && window.bookshelf.userData);
    await page.evaluate(() => {
        window.bookshelf.saveUserData = async () => {};
        window.HubAuth.renderSignInButton = () => {};
        const mem = new Map();
        const adapter = window.bookshelf.storage.adapter;
        adapter.readJSON = async (path) => (mem.has(path) ? JSON.parse(JSON.stringify(mem.get(path))) : null);
        adapter.writeJSON = async (path, data) => { mem.set(path, JSON.parse(JSON.stringify(data))); };
    });
    await mockSyncReady(page, true);
    return errors;
}

async function newArticleWithBook(page, title = '公開テスト') {
    await page.evaluate(() => window.bookshelf.openPublishPagesModal());
    await page.click('#art-new');
    if (title) await fillArtTitle(page, title);
    // X3(イシュー#528): 「本」単体ブロックの新規追加入口は無くなった。1冊入れるだけなら本棚ブロックで足りる。
    await addBlock(page, 'shelf', 'last');
    await page.locator('#art-drawer-list .art-drawer-item').first().click();
    // イシュー#770 (#759-1): PC でも引き出しは真ん中のシート＝本棚ブロックで開いたままの幕を閉じてから次を押す
    await closeArtSheet(page);
    await leaveForm(page);
}

async function openPanel(page) {
    await openPublishPanel(page);
    await expect(page.locator('#art-publish-modal')).toHaveClass(/show/);
}

test('公開前チェック: 必須 (タイトル・本1冊以上) が欠けると公開ボタンが無効になり、チェックが自動で開く', async ({ page }) => {
    const errors = await boot(page);
    await page.evaluate(() => window.bookshelf.openPublishPagesModal());
    await page.click('#art-new');
    await openPanel(page);
    await expect(page.locator('#art-pub-go')).toBeDisabled();
    await expect(page.locator('#art-pub-check')).toHaveAttribute('open', '');
    await expect(page.locator('.art-pub-check-row[data-check="title"]')).toHaveClass(/is-ng/);
    await expect(page.locator('.art-pub-check-row[data-check="books"]')).toHaveClass(/is-ng/);
    await page.click('#art-pub-close');

    await fillArtTitle(page, 'タイトルあり');
    await addBlock(page, 'shelf', 'last'); // X3(イシュー#528): 「本」単体ブロックの新規追加入口は無い
    await page.locator('#art-drawer-list .art-drawer-item').first().click();
    // イシュー#770 (#759-1): PC でも引き出しは真ん中のシート＝本棚ブロックで開いたままの幕を閉じてから次を押す
    await closeArtSheet(page);
    await openPanel(page);
    await expect(page.locator('#art-pub-go')).toBeEnabled();
    // 必須が揃えば 1行に畳む (推奨＝タグ無しは警告だけで公開は止めない)
    await expect(page.locator('#art-pub-check')).not.toHaveAttribute('open', '');
    await expect(page.locator('.art-pub-check-row[data-check="tags"]')).toHaveClass(/is-warn/);
    expect(errors).toEqual([]);
});

test('広告: ハブ×Free は運営のタグ固定 (ロック表示＋「Plus を見る」リンク1つ)', async ({ page }) => {
    const errors = await boot(page, { target: 'hub', plan: 'free' });
    await newArticleWithBook(page);
    await openPanel(page);
    await expect(page.locator('#art-pub-ad .art-pub-lock')).toContainText('運営の広告が付きます');
    await expect(page.locator('#art-pub-ad a.art-pub-link')).toHaveCount(1);
    await expect(page.locator('#art-pub-ad a.art-pub-link')).toHaveText('Plus を見る');
    await expect(page.locator('#art-pub-ad input[type="radio"]')).toHaveCount(0);
    expect(errors).toEqual([]);
});

test('広告: ハブ×Plus (タグ登録済み) は 自分のタグ/付けない の2択で、既定は自分のタグ。選んだ値は記事に保存される', async ({ page }) => {
    const errors = await boot(page, { target: 'hub', plan: 'plus', affiliateId: 'mine-22' });
    await newArticleWithBook(page);
    await openPanel(page);
    await openArtAdChoice(page);
    const radios = page.locator('#art-pub-ad input[name="art-pub-adtag"]');
    await expect(radios).toHaveCount(2);
    await expect(page.locator('#art-pub-ad input[value="own"]')).toBeChecked();
    await expect(page.locator('#art-pub-ad')).toContainText('mine-22');
    await expect(page.locator('#art-pub-ad')).not.toContainText('運営の広告が付きます');
    await page.locator('#art-pub-ad input[value="none"]').check();
    await expect(page.locator('#art-pub-ad')).toContainText('「広告」ラベルは出ません');
    expect((await getArtDraft(page)).adTag).toBe('none');
    expect(errors).toEqual([]);
});

test('広告: Plus でタグ未登録なら丸を出さず「付けない」は外れている (「広告」は出る)・その場の欄で登録すると選べる', async ({ page }) => {
    const errors = await boot(page, { target: 'hub', plan: 'plus', affiliateId: '' });
    await newArticleWithBook(page);
    await openPanel(page);
    await openArtAdChoice(page);
    await expect(page.locator('#art-pub-ad input[type="radio"]')).toHaveCount(0); // イシュー#1210: 選べない丸を並べない
    await expect(page.locator('#art-pub-ad')).toContainText('ID：未登録');
    // イシュー#1065: 選んでいない記事は、push すると「広告」が出る (art-ad-line-1065.spec.js)＝「付けない」が選ばれた姿にしない
    await expect(page.locator('#art-pub-ad-off')).not.toBeChecked();
    await expect(page.locator('#art-pub-ad-note')).toContainText('「広告」ラベルが出ます');
    // イシュー#1022: 登録はアプリの設定へ行かずに済む (イシュー#1065: 欄は「送り先の設定」に在り、［自分の ID を登録する］でその場に重なる)
    await expect(page.locator('#art-pub-ad a.art-pub-link')).toHaveCount(0);
    await page.locator('#art-fin-own-set').click();
    await expect(page.locator('#art-target-sheet')).toBeVisible();
    await expect(page.locator('#settings-modal')).not.toHaveClass(/show/);
    await page.fill('#setting-affiliate-id', 'mine-22');
    await page.locator('#setting-affiliate-id').blur();
    await expect(page.locator('#art-pub-ad')).toContainText('自分の Amazon アソシエイト ID（mine-22）');
    await expect(page.locator('#art-pub-ad input[value="own"]')).toBeEnabled();
    await expect(page.locator('#art-pub-ad input[value="own"]')).toBeChecked();
    await expect(page.locator('#art-pub-ad')).toContainText('「広告」ラベルを自動で表示します');
    // 欄に字を入れたまま直に［完了］を押しても、その1回で保存されて閉じる。続けてラジオも1回で選べる
    await page.fill('#setting-affiliate-id', 'mine-23');
    await page.locator('#art-target-sheet-done').click();
    await expect(page.locator('#art-target-sheet')).toBeHidden();
    await expect(page.locator('#art-pub-ad')).toBeVisible();
    await page.locator('#art-pub-ad input[value="none"]').click();
    await expect(page.locator('#art-pub-ad input[value="none"]')).toBeChecked();
    expect((await getArtDraft(page)).adTag).toBe('none');
    await expect(page.locator('#art-pub-ad')).toContainText('自分の Amazon アソシエイト ID（mine-23）');
    expect(errors).toEqual([]);
});

test('広告: 公開先 GitHub はプラン不問で 自分のタグ/付けない (運営のタグは入らない)・索引注記を出す', async ({ page }) => {
    const errors = await boot(page, { target: 'github', plan: 'free', github: true, affiliateId: 'mine-22' });
    await newArticleWithBook(page);
    await openPanel(page);
    await openArtAdChoice(page);
    await expect(page.locator('#art-pub-ad input[name="art-pub-adtag"]')).toHaveCount(2);
    await expect(page.locator('#art-pub-ad .art-pub-lock')).toHaveCount(0);
    await expect(page.locator('#art-pub-ad')).toContainText('運営の広告は付きません');
    await page.locator('#art-ad-sheet-done').click();
    await expect(page.locator('#art-pub-target')).toContainText('自分の GitHub');
    await openPublishTargetEdit(page);
    await expect(page.locator('#art-target-gh-note')).toBeVisible();
    await expect(page.locator('#art-target-gh-note')).toHaveText('Asayake Reads の一覧・タグ検索には載りません。');
    expect(errors).toEqual([]);
});

test('送り先: 1行で出て、押すと「送り先の設定」。GitHub の連携の案内は送り先に GitHub を選んだ時だけ・名前は1行で、変える所は管理画面', async ({ page }) => {
    const errors = await boot(page, { target: 'hub', github: false });
    await newArticleWithBook(page);
    await openPanel(page);
    const tgt = page.locator('#art-pub-target');
    await expect(page.locator('#art-pub-target-change')).toHaveText('送り先Asayake Reads（テスト太郎）');
    await expect(tgt.locator('a, button')).toHaveCount(1);             // 行の中の押す所は1つ
    await expect(page.locator('#art-pub-target-edit')).toBeHidden();   // 切り替えは畳んである
    await openPublishTargetEdit(page);
    await expect(page.locator('#art-target-name')).toHaveText('テスト太郎');
    await expect(page.locator('#art-head-admin')).toBeVisible();
    await expect(page.locator('#art-head-admin')).toHaveAttribute('href', READS_ADMIN_URL);
    // 「設定で連携」はパネルを閉じて設定の同期を開く
    await page.selectOption('#publish-target-select', 'github');
    await page.locator('#art-pub-github-link a', { hasText: '設定で連携' }).click();
    await expect(page.locator('#art-publish-modal')).not.toHaveClass(/show/);
    await expect(page.locator('#sync-section')).toBeVisible();
    expect(errors).toEqual([]);
});

test('送り先: GitHub 連携済みなら、GitHub を選んでも連携の案内は出ない', async ({ page }) => {
    const errors = await boot(page, { target: 'hub', github: true });
    await newArticleWithBook(page);
    await openPanel(page);
    await openPublishTargetEdit(page);
    await page.selectOption('#publish-target-select', 'github');
    await expect(page.locator('#art-pub-target')).toContainText('自分の GitHub');
    await expect(page.locator('#publish-repo-select')).toBeVisible();
    await expect(page.locator('#art-pub-github-link')).toBeHidden();
    expect(errors).toEqual([]);
});

test('公開パネル: ←・ESC・戻るでパネルだけ閉じ、エディタは残る', async ({ page }) => {
    const errors = await boot(page);
    await newArticleWithBook(page);
    for (const how of ['x', 'esc', 'back']) {
        await openPanel(page);
        if (how === 'x') await page.click('#art-pub-close');
        if (how === 'esc') await page.keyboard.press('Escape');
        if (how === 'back') await page.goBack(); // 新しい形は全画面の面＝枠外が無い
        await expect(page.locator('#art-publish-modal')).not.toHaveClass(/show/);
        await expect(page.locator('#publish-pages-modal')).toHaveClass(/show/);
        await expect(page.locator('#art-edit-view')).toBeVisible();
    }
    expect(errors).toEqual([]);
});

test('ヘッダー1行: フッターは無く、⋯メニューに複製・削除。ESC と枠外クリックはメニューだけ閉じる', async ({ page }) => {
    const errors = await boot(page);
    await newArticleWithBook(page, '操作メニュー');
    await flushArtSave(page);
    await expect(page.locator('.pp-edit-actions')).toHaveCount(0);
    await expect(page.locator('#art-page-ops')).toBeVisible();
    await page.click('#art-more-btn');
    await expect(page.locator('#art-more-menu')).toBeVisible();
    await expect(page.locator('#art-more-menu #art-dup')).toBeVisible();
    await expect(page.locator('#art-more-menu #art-del')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.locator('#art-more-menu')).toBeHidden();
    await expect(page.locator('#publish-pages-modal')).toHaveClass(/show/);
    await page.click('#art-more-btn');
    await page.locator('#art-title-text').click();
    await expect(page.locator('#art-more-menu')).toBeHidden();
    // 削除は確認つき (キャンセルすれば消えない)
    await page.click('#art-more-btn');
    await page.click('#art-del');
    await expect(page.locator('.cfm-box')).toBeVisible();
    await page.click('.cfm-cancel');
    await expect(page.locator('#art-edit-view')).toBeVisible();
    expect(errors).toEqual([]);
});
