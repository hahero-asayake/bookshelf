// イシュー#1065 (案イ) artFinish: 一覧の頭 (［新しい記事］と「送り先」)・1行の道具・カードの ⋯・「送り先の設定」。
// 切り替えが切の時の形は今の spec (art-list-grid-785・article-editor-tidy-1022 など) が守る。
import { test, expect } from './helpers/test-base.js';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { mockSyncReady } from './helpers/sync.js';

const here = dirname(fileURLToPath(import.meta.url));
const UD = readFileSync(join(here, '../fixtures/fixture-userdata.json'), 'utf-8');
const LIB = readFileSync(join(here, '../fixtures/fixture-library.json'), 'utf-8');
const ARTICLES_PATH = 'private/publish/articles.json';
const BASE = Date.UTC(2026, 10, 1, 0, 0, 0);

// p1＝push済 (変更なし)・d1＝未push
function sampleArticles() {
    const mk = (id, title, extra) => Object.assign({
        id, slug: id, publicId: null, title, tags: [],
        blocks: [{ id: 'b-' + id, type: 'text', markdown: '本文' }],
        theme: { layout: 'book-a-shelf-a', color: 'gold-white' }, sourceShelfId: null,
        published: false, createdAt: BASE, updatedAt: BASE + 60000, lastBuiltAt: null,
    }, extra);
    return [
        mk('p1', '星屑の観測所を読んで', { published: true, publicId: 'pubp1xxxxx', lastBuiltAt: BASE + 60001 }),
        mk('d1', '雨の日の読書'),
    ];
}

async function boot(page, flags = {}, sync = { method: 'local', hub: { username: 'u1065' } }) {
    await page.addInitScript(([u, l, fl, sy]) => {
        for (const [k, v] of Object.entries(fl)) localStorage.setItem('bookshelf.flag.' + k, v);
        localStorage.setItem('virtualBookshelf_userData', u);
        localStorage.setItem('virtualBookshelf_library', l);
        localStorage.setItem('bookshelf_sync', JSON.stringify(sy));
    }, [UD, LIB, flags, sync]);
    await page.goto('index.html');
    await expect.poll(() => page.evaluate(() => !!(window.bookshelf && window.bookshelf.userData))).toBe(true);
    await page.evaluate(([arts, path]) => {
        window.bookshelf.saveUserData = async () => {};
        if (window.HubAuth) window.HubAuth.renderSignInButton = () => {};
        const mem = new Map([[path, { articles: arts }]]);
        const ad = window.bookshelf.storage.adapter;
        ad.readJSON = async (p) => (mem.has(p) ? JSON.parse(JSON.stringify(mem.get(p))) : null);
        ad.writeJSON = async (p, d) => { mem.set(p, JSON.parse(JSON.stringify(d))); };
    }, [sampleArticles(), ARTICLES_PATH]);
    await mockSyncReady(page, true);
    await page.evaluate(() => window.bookshelf.openPublishPagesModal());
    await expect(page.locator('#publish-pages-modal')).toBeVisible();
    await expect(page.locator('#art-list .pp-card[data-id="p1"]')).toBeVisible();
}
const openCard = (page, id) => page.locator(`#art-list .pp-card[data-id="${id}"] .pp-card-art`).click();
const FIN = { artFinish: '1' };
const face = (page) => page.locator('#art-publish-modal');
const openFace = async (page) => {
    await page.locator('#art-publish-header').click();
    await expect(face(page)).toBeVisible();
    await expect(page.locator('#art-pub-title-text')).toHaveText('仕上げと送信');
    await expect.poll(() => page.locator('#art-fin-frame').getAttribute('data-look')).not.toBeNull(); // 出る姿が描けた
};
const HUB = { method: 'local', hub: { username: 'u1065', apiBase: 'https://hub.invalid', bookshelfBase: 'https://reads.invalid/u1065/' } };
const sheet = (page) => page.locator('#art-target-sheet');
const syncCfg = (page) => page.evaluate(() => JSON.parse(localStorage.getItem('bookshelf_sync')));

// 字の中央とボタンの中央のずれ (px)。アイコンが見えている時は、アイコンと字を合わせた幅で見る
const centerGap = (loc) => loc.evaluate((b) => {
    const r = b.getBoundingClientRect();
    const xs = [...b.querySelectorAll('.h-icon svg, .pp-list-btn-label')].map((e) => e.getBoundingClientRect()).filter((x) => x.width > 0 && getComputedStyle(b.querySelector('.h-icon')).visibility !== 'hidden' || x.height < r.height);
    const vis = xs.filter((x) => x.width > 0);
    const lbl = b.querySelector('.pp-list-btn-label').getBoundingClientRect();
    const iconShown = getComputedStyle(b.querySelector('.h-icon')).visibility !== 'hidden';
    const l = iconShown ? Math.min(...vis.map((x) => x.left)) : lbl.left;
    return { x: (l + lbl.right) / 2 - (r.left + r.width / 2), y: (lbl.top + lbl.bottom) / 2 - (r.top + r.height / 2), h: r.height, cut: b.querySelector('.pp-list-btn-label').scrollWidth > b.querySelector('.pp-list-btn-label').clientWidth };
});

// 見た目は36でも、指で押せる範囲は上下に4ずつ広い (44)。箱の外の点を押した時に、そのボタンへ届くかで見る
const hit44 = (loc) => loc.evaluate((b) => {
    const r = b.getBoundingClientRect(), x = r.left + r.width / 2;
    return [r.top - 3.5, r.bottom + 3.5].every((y) => { const e = document.elementFromPoint(x, y); return !!e && (e === b || b.contains(e)); });
});

for (const vp of [{ name: 'PC 1280', width: 1280, height: 800 }, { name: 'スマホ 390', width: 390, height: 844 }]) {
    test.describe(`一覧の頭と「送り先の設定」 (イシュー#1065 artFinish・${vp.name})`, () => {
        test.use({ viewport: { width: vp.width, height: vp.height } });

        test('頭は［新しい記事］と送り先。道具は検索・並び順・選択の1行で、字が枠の中央に在る', async ({ page }) => {
            await boot(page, FIN, HUB);
            await expect(page.locator('#art-new')).toHaveText('新しい記事', { useInnerText: true });
            await expect(page.locator('#art-head-more')).toBeHidden();
            await expect(page.locator('#art-admin-open')).toBeHidden();
            await expect(page.locator('#art-push-dest')).toHaveText('送り先：Asayake Reads');
            await expect(page.locator('#art-list-tools button:visible')).toHaveText(['並び順', '選択']);
            const s = await page.locator('#art-list-search').boundingBox();
            for (const id of ['#art-list-sort-btn', '#art-list-select']) {
                const b = await page.locator(id).boundingBox();
                expect(Math.abs((b.y + b.height / 2) - (s.y + s.height / 2))).toBeLessThanOrEqual(1); // 同じ1行
                const g = await centerGap(page.locator(id));
                expect(g.h).toBe(36);
                if (vp.width < 900) expect(await hit44(page.locator(id)), id).toBe(true);
                expect(Math.abs(g.x)).toBeLessThanOrEqual(1);
                expect(Math.abs(g.y)).toBeLessThanOrEqual(1);
                expect(g.cut).toBe(false);
            }
            expect((await page.locator('#art-new').boundingBox()).height).toBe(36);
            if (vp.width < 900) expect(await hit44(page.locator('#art-new'))).toBe(true);
            expect((await page.locator('#art-dest-open').boundingBox()).height).toBeGreaterThanOrEqual(44);
            expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
        });

        test('［並び順］で絞ると件数の行に出て、［すべて解除］で戻る。タグごとに分けられる', async ({ page }) => {
            await boot(page, FIN, HUB);
            await page.locator('#art-list-sort-btn').click();
            const ls = page.locator('#art-list-sheet');
            await expect(ls).toBeVisible();
            await expect(ls.locator('.art-add-sheet-hd')).toHaveText('並び順と絞り込み');
            await ls.locator('[data-filter="unpushed"]').click();
            await page.locator('#art-list-sheet-close').click();
            await expect(ls).toBeHidden();
            await expect(page.locator('#art-list-count-text')).toHaveText('2件中 1件・未送信');
            await expect(page.locator('#art-list .pp-card')).toHaveCount(1);
            await page.locator('#art-list-clear').click();
            await expect(page.locator('#art-list .pp-card')).toHaveCount(2);
            await page.locator('#art-list-sort-btn').click();
            const group = ls.getByRole('checkbox', { name: 'タグごとに分ける' });
            await expect(group).toHaveAttribute('aria-checked', 'false');
            await group.click();
            await expect(group).toHaveAttribute('aria-checked', 'true');
            await page.goBack(); // 戻る1回で画面だけ閉じる
            await expect(ls).toBeHidden();
            await expect(page.locator('#art-list .pp-tag-head')).toHaveCount(1);
        });

        test('カードの ⋯: 送信済は push・URL・管理画面・削除、未送信 は push・削除 (複製は無い)', async ({ page, context, browserName }) => {
            const canRead = browserName === 'chromium'; // webkit はクリップボードを読む許可を渡せない＝押した後の知らせが出る所までを見る
            if (canRead) await context.grantPermissions(['clipboard-read', 'clipboard-write']);
            await boot(page, FIN, HUB);
            const more = (id) => page.locator(`#art-list .pp-card[data-id="${id}"] .pp-row-more`);
            const items = page.locator('#art-row-menu .art-more-item:visible');
            await more('p1').click();
            await expect(items).toHaveText(['送信', '記事の URL をコピー', '管理画面で開く', '削除']);
            await page.locator('#art-row-menu [data-row-act="url"]').click();
            if (canRead) await expect(page.locator('.toast', { hasText: '記事の URL をコピーしました。' })).toBeVisible();
            else await expect(page.locator('.toast').first()).toBeVisible();
            if (canRead) expect(await page.evaluate(() => navigator.clipboard.readText())).toBe('https://reads.invalid/u1065/pubp1xxxxx/');
            await more('d1').click();
            await expect(items).toHaveText(['送信', '削除']);
        });

        test('送り先の設定: 一覧から開き、GitHub に替えると欄が出て保存される。Esc と戻るはこの画面だけを閉じる', async ({ page }) => {
            await boot(page, FIN, HUB);
            await page.locator('#art-dest-open').click();
            await expect(sheet(page)).toBeVisible();
            await expect(page.locator('#art-head-admin')).toBeVisible(); // 管理画面の口は id のままここに在る
            await expect(page.locator('#art-target-page')).toHaveAttribute('href', 'https://reads.invalid/u1065/');
            await expect(page.locator('#art-head-free-note')).toBeVisible();
            await expect(page.locator('#setting-affiliate-id')).toBeHidden(); // 無料で Asayake Reads に送る人には出さない
            await page.locator('#publish-target-select').selectOption('github');
            await expect(page.locator('#art-push-dest')).toHaveText('送り先：GitHub');
            await expect(page.locator('#art-pub-github-link')).toBeVisible(); // 未連携の間は案内の1行だけ (イシュー#1210)
            await expect(page.locator('#publish-repo-select')).toBeHidden();
            await expect(page.locator('#art-head-admin')).toBeHidden();
            await expect(page.locator('#art-target-name-sec')).toBeHidden();
            await page.locator('#setting-affiliate-id').fill('mytag-22');
            await page.locator('#art-target-sheet-done').click();
            await expect(sheet(page)).toBeHidden();
            expect((await syncCfg(page)).publish.target).toBe('github');
            await page.locator('#art-dest-open').click();
            await expect(page.locator('#setting-affiliate-id')).toHaveValue('mytag-22');
            await page.keyboard.press('Escape');
            await expect(sheet(page)).toBeHidden();
            await expect(page.locator('#publish-pages-modal')).toBeVisible();
            await page.locator('#art-dest-open').click();
            await expect(sheet(page)).toBeVisible();
            await page.goBack();
            await expect(sheet(page)).toBeHidden();
            await expect(page.locator('#art-list')).toBeVisible();
        });

        test('送り先の設定: 「仕上げと送信」の送り先の行からも開き、替えると面の行と広告の字が変わる', async ({ page }) => {
            await boot(page, FIN, HUB);
            await openCard(page, 'p1');
            await openFace(page);
            // 広告は、無料プランで外せない事が行で読める。選ぶ所と説明は押して開く中
            await expect(page.locator('#art-fin-ad-row')).toContainText('運営の広告つき（無料では外せません）');
            await expect(page.locator('#art-pub-ad')).toBeHidden();
            await page.locator('#art-fin-ad-row').click();
            await expect(page.locator('#art-pub-ad')).toContainText('商品リンクに運営の広告が付きます（無料プランでは外せません）');
            await expect(page.locator('#art-pub-ad')).toBeVisible();
            await page.goBack(); // 戻る1回で広告の1枚だけ閉じる
            await expect(page.locator('#art-ad-sheet')).toBeHidden();
            await expect(face(page)).toBeVisible();
            await page.locator('#art-pub-target-change').click();
            await expect(sheet(page)).toBeVisible();
            await page.locator('#publish-target-select').selectOption('github');
            await page.keyboard.press('Escape');
            await expect(sheet(page)).toBeHidden();
            await expect(face(page)).toBeVisible();
            await expect(page.locator('#art-pub-target-change')).toContainText('自分の GitHub');
            await expect(page.locator('#art-fin-ad-row')).toContainText('付けない（運営の広告も付きません）');
            await page.locator('#art-fin-ad-row').click();
            await expect(page.locator('#art-pub-ad')).toContainText('運営の広告は付きません');
            await expect(page.locator('#art-pub-ad')).toContainText('ID：未登録');
            await page.locator('#art-fin-own-set').click(); // 登録する所へ
            await page.locator('#setting-affiliate-id').fill('mytag-22');
            await page.goBack();
            await expect(sheet(page)).toBeHidden();
            await expect(page.locator('#art-ad-sheet')).toBeVisible(); // 開いた所 (広告の1枚) へ戻る
            await expect(page.locator('#art-pub-ad')).toContainText('自分の Amazon アソシエイト ID（mytag-22）');
            await expect(page.locator('#art-fin-ad-row')).toContainText('自分の ID（mytag-22）');
            await page.keyboard.press('Escape');
            await expect(page.locator('#art-ad-sheet')).toBeHidden();
            await expect(face(page)).toBeVisible();
        });

        test('リポジトリが未設定のまま一覧から push すると、［送り先を選ぶ］で「送り先の設定」が開く', async ({ page }) => {
            await boot(page, FIN, { ...HUB, github: { token: 'dummy-for-test' }, publish: { target: 'github' } });
            await page.locator('#art-list .pp-card[data-id="d1"] .pp-row-more').click();
            await page.locator('#art-row-menu [data-row-act="publish"]').click();
            await page.getByRole('button', { name: '送り先を選ぶ' }).click();
            await expect(sheet(page)).toBeVisible();
            await expect(page.locator('#publish-repo-select')).toBeFocused();
            await expect(page.locator('#art-list-view')).toBeVisible(); // 記事は開かない
        });

        test('送り先の設定から設定の画面へ移れる (GitHub の連携)', async ({ page }) => {
            await boot(page, FIN, HUB);
            await page.locator('#art-dest-open').click();
            await page.locator('#publish-target-select').selectOption('github');
            await page.locator('#art-pub-github-link a').click();
            await expect(page.locator('#settings-modal')).toBeVisible();
            await expect(sheet(page)).toBeHidden();
            await page.goBack(); // 戻る1回で設定が閉じる
            await expect(page.locator('#settings-modal')).toBeHidden();
        });
    });
}
