// イシュー#779: 公開の記事一覧の検索・並べ替え・絞り込み・行の ⋯ (切り替え bookshelf.flag.artListTools)。
// iPhone 13 の画面 (390px) で、60件の見本 (題・本文・本・本棚・公開中/未公開・中身が空・別の版を混ぜる・時刻は固定) を使う。
// 保存先は adapter の readJSON/writeJSON を手元の入れ物に差し替える (articles.json の中身で結果を見る)。
// まとめて消す (artListBulk) はまだ入っていない＝ここには書かない。
import { test, expect } from './helpers/test-base.js';
import { devices } from '@playwright/test';
import { mockSyncReady } from './helpers/sync.js';
import { pickArtListOption, artListOptionValue, artListFilterTexts } from './helpers/art-list.js';
import { mockRunPublishExport } from './helpers/app-misc.js';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const here = dirname(fileURLToPath(import.meta.url));
const UD = readFileSync(join(here, '../fixtures/fixture-userdata.json'), 'utf-8');
const LIB = readFileSync(join(here, '../fixtures/fixture-library.json'), 'utf-8');
const ARTICLES_PATH = 'private/publish/articles.json';

const { defaultBrowserType: _ignored, ...iphone13 } = devices['iPhone 13'];
test.use(iphone13);

const BASE = Date.UTC(2026, 10, 1, 0, 0, 0);
const pad = (i) => String(i).padStart(2, '0');
// 60件の見本。更新の順は作った順と別の並び ((i*37)%60 は 1〜60 の並べ替え)
function sampleArticles() {
    const out = [];
    for (let i = 1; i <= 60; i++) {
        const a = {
            id: 'a' + pad(i), slug: 'a' + pad(i), publicId: null, title: '記事' + pad(i), tags: [],
            blocks: [{ id: 'b' + pad(i), type: 'text', markdown: '本文' }],
            theme: { layout: 'book-a-shelf-a', color: 'gold-white' }, sourceShelfId: null,
            published: false, createdAt: BASE + i * 60000, updatedAt: BASE + 10000000 + ((i * 37) % 60) * 60000, lastBuiltAt: null,
        };
        if (i % 5 === 0) { a.published = true; a.publicId = 'pub' + pad(i) + 'xxxxx'; a.lastBuiltAt = a.updatedAt + 1; }
        out.push(a);
    }
    const at = (i) => out[i - 1];
    at(7).title = '雨の日の読書';
    at(13).blocks[0].markdown = '湖のほとりで読む';
    at(21).blocks = [{ id: 'bk21', type: 'book', asin: 'B000000003', show: { memo: true } }];
    at(33).blocks = [{ id: 'sh33', type: 'shelf', shelfId: 'fixshelf', items: [{ asin: 'B000000001' }] }];
    // 中身が空: 一覧の新規作成の既定の題でブロック無し／本の入口が入れた形 (題＝本の題名・show が全部 false)
    Object.assign(at(39), { title: '無題の記事', blocks: [] });
    Object.assign(at(41), { title: 'フィクスチャの本 2', blocks: [{ id: 'bk41', type: 'book', asin: 'B000000002', show: { memo: false } }] });
    // 別の版 (#778 の印)
    at(50).mergeNote = { role: 'original', pair: 'a51', at: BASE };
    at(51).mergeNote = { role: 'variant', pair: 'a50', at: BASE };
    return out;
}

async function boot(page, { flag = null, bulkFlag = null, articles = sampleArticles() } = {}) {
    await page.addInitScript(([u, l, f, bf]) => {
        if (bf) localStorage.setItem('bookshelf.flag.artListBulk', bf);
        localStorage.setItem('virtualBookshelf_userData', u);
        localStorage.setItem('virtualBookshelf_library', l);
        localStorage.setItem('bookshelf_sync', JSON.stringify({ method: 'local' }));
        if (f) localStorage.setItem('bookshelf.flag.artListTools', f);
    }, [UD, LIB, flag, bulkFlag]);
    await page.goto('index.html');
    await expect.poll(() => page.evaluate(() => !!(window.bookshelf && window.bookshelf.userData))).toBe(true);
    await page.evaluate(([arts, path]) => {
        window.bookshelf.saveUserData = async () => {};
        if (window.HubAuth) window.HubAuth.renderSignInButton = () => {};
        const mem = new Map([[path, { articles: arts }]]);
        window.mem779 = mem;
        const ad = window.bookshelf.storage.adapter;
        ad.readJSON = async (p) => (mem.has(p) ? JSON.parse(JSON.stringify(mem.get(p))) : null);
        // writes779＝articles.json に届いた回数。failWrite779 を立てると書き込みが落ちる (⑦)
        window.writes779 = 0;
        ad.writeJSON = async (p, d) => {
            if (window.failWrite779) throw new Error('offline');
            if (p === path) window.writes779++;
            mem.set(p, JSON.parse(JSON.stringify(d)));
        };
    }, [articles, ARTICLES_PATH]);
    await mockSyncReady(page, true);
    await openList(page);
}
const openList = (page) => page.evaluate(() => window.bookshelf.openPublishPagesModal());
const titles = (page) => page.locator('#art-list .pp-row .pp-row-title').allTextContents();
const rows = (page) => page.locator('#art-list .pp-row');
const rowOf = (page, t) => page.locator('#art-list .pp-row', { has: page.locator('.pp-row-title', { hasText: new RegExp('^' + t + '$') }) });
const savedIds = (page) => page.evaluate((p) => (window.mem779.get(p).articles || []).map((a) => a.id), ARTICLES_PATH);
const saved = (page, id) => page.evaluate(([p, id]) => (window.mem779.get(p).articles || []).find((a) => a.id === id) || null, [ARTICLES_PATH, id]);

async function search(page, q, expected) {
    await page.fill('#art-list-search', q);
    await expect.poll(async () => (await titles(page)).sort()).toEqual([...expected].sort());
}

test.describe('記事一覧の検索・並べ替え・絞り込み (イシュー#779)', () => {
    test('① 題・本文・本の題名・著者・本棚名で当たる。当たらない語は0件の文と［条件を消す］', async ({ page }) => {
        await boot(page);
        await expect(rows(page)).toHaveCount(60);
        await search(page, '雨の日', ['雨の日の読書']);
        await expect(page.locator('#art-list-count-text')).toHaveText('60件中 1件');
        await search(page, '湖のほとり', ['記事13']);
        // 本の題名は本ブロックの本 (記事21・フィクスチャの本 3) と本棚の中の本 (記事33・フィクスチャの本 1) の両方で当たる
        await search(page, 'フィクスチャの本', ['記事21', '記事33', 'フィクスチャの本 2']);
        await search(page, '著者B', ['記事21']);
        await search(page, 'テスト本棚', ['記事33']);
        await search(page, 'どこにも無い語', []);
        const empty = page.locator('#art-list .pp-empty-filtered');
        await expect(empty).toContainText('条件に合う記事がありません。');
        await empty.getByRole('button', { name: '条件を消す' }).click();
        await expect(rows(page)).toHaveCount(60);
        await expect(page.locator('#art-list-search')).toHaveValue('');
    });

    test('② 並べ替え3種の順。選んだ並び順は再読込の後も残る', async ({ page }) => {
        const arts = sampleArticles();
        const byUpdated = [...arts].sort((a, b) => b.updatedAt - a.updatedAt).map((a) => a.title);
        const byCreated = [...arts].sort((a, b) => b.createdAt - a.createdAt).map((a) => a.title);
        const coll = new Intl.Collator('ja', { numeric: true, sensitivity: 'base' });
        const byTitle = arts.map((a) => a.title).sort((x, y) => coll.compare(x, y));
        await boot(page);
        await expect.poll(() => titles(page)).toEqual(byUpdated);
        await pickArtListOption(page, 'sort', 'created');
        await expect.poll(() => titles(page)).toEqual(byCreated);
        await pickArtListOption(page, 'sort', 'title');
        await expect.poll(() => titles(page)).toEqual(byTitle);
        await page.reload();
        await expect.poll(() => page.evaluate(() => !!(window.bookshelf && window.bookshelf.userData))).toBe(true);
        await page.evaluate(([arts, path]) => {
            const mem = new Map([[path, { articles: arts }]]);
            window.mem779 = mem;
            const ad = window.bookshelf.storage.adapter;
            ad.readJSON = async (p) => (mem.has(p) ? JSON.parse(JSON.stringify(mem.get(p))) : null);
            ad.writeJSON = async (p, d) => { mem.set(p, d); };
        }, [arts, ARTICLES_PATH]);
        await mockSyncReady(page, true);
        await openList(page);
        await expect.poll(() => artListOptionValue(page, 'sort')).toBe('title');
        await expect.poll(() => titles(page)).toEqual(byTitle);
    });

    test('③ 絞り込みごとの件数。「別の版あり」は #778 の印の付いた記事だけ', async ({ page }) => {
        await boot(page);
        await expect(rows(page)).toHaveCount(60);
        const optText = () => artListFilterTexts(page);
        await expect.poll(optText).toEqual(['すべて（60）', '公開中（12）', '未公開（48）', '中身が空（2）', '別の版あり（2）']);
        const expectFilter = async (v, n) => { await pickArtListOption(page, 'filter', v); await expect(rows(page)).toHaveCount(n); };
        await expectFilter('published', 12);
        await expectFilter('unpublished', 48);
        await expectFilter('empty', 2);
        expect((await titles(page)).sort()).toEqual(['フィクスチャの本 2', '無題の記事']);
        await expectFilter('variant', 2);
        expect((await titles(page)).sort()).toEqual(['記事50', '記事51']);
        await expect(page.locator('#art-list .pp-status-ver')).toHaveCount(2);
    });

    test('④ 検索の語と絞り込みは、記事を開いて戻ると保ち、一覧を閉じて開くと消える', async ({ page }) => {
        await boot(page);
        await pickArtListOption(page, 'filter', 'unpublished');
        await search(page, '雨の日', ['雨の日の読書']);
        await rowOf(page, '雨の日の読書').locator('[data-act=edit]').click();
        await expect(page.locator('#art-back')).toBeVisible();
        await page.click('#art-back');
        await expect.poll(() => titles(page)).toEqual(['雨の日の読書']);
        await expect(page.locator('#art-list-search')).toHaveValue('雨の日');
        await expect.poll(() => artListOptionValue(page, 'filter')).toBe('unpublished');
        await page.click('#publish-pages-close');
        await expect(page.locator('#publish-pages-modal')).toBeHidden();
        await openList(page);
        await expect(page.locator('#art-list-search')).toHaveValue('');
        await expect.poll(() => artListOptionValue(page, 'filter')).toBe('all');
        await expect(rows(page)).toHaveCount(60);
    });

    test('⑤ 新規作成・複製の後は条件が消え、複製した記事が見える', async ({ page }) => {
        await boot(page);
        await pickArtListOption(page, 'filter', 'published');
        await search(page, '記事05', ['記事05']);
        await rowOf(page, '記事05').locator('[data-act=more]').click();
        await page.locator('#art-row-menu [data-row-act=dup]').click();
        await expect(page.locator('#art-list-search')).toHaveValue('');
        await expect.poll(() => artListOptionValue(page, 'filter')).toBe('all');
        await expect(rows(page)).toHaveCount(61);
        await expect(page.locator('#art-list .pp-row-title', { hasText: '記事05' })).toHaveCount(2);
        // 新規作成も条件を消す
        await search(page, '雨の日', ['雨の日の読書']);
        await page.click('#art-new');
        await expect(page.locator('#art-back')).toBeVisible();
        await page.click('#art-back');
        await expect(page.locator('#art-list-search')).toHaveValue('');
        await expect(rows(page)).toHaveCount(61);
    });

    test('[今の道] ⑥ 行の ⋯ の複製・公開の取消・削除は、記事を開いた時の ⋯ と同じ結果になる (articles.json で見る)', async ({ page }) => {
        await boot(page);
        await mockRunPublishExport(page);
        const menu = page.locator('#art-row-menu');
        // 未公開の行は「公開を取り消す」を出さない。Esc と枠外はメニューだけを閉じる
        await rowOf(page, '記事01').locator('[data-act=more]').click();
        await expect(menu).toBeVisible();
        await expect(menu.locator('[data-row-act=unpublish]')).toBeHidden();
        await page.keyboard.press('Escape');
        await expect(menu).toBeHidden();
        await expect(page.locator('#publish-pages-modal')).toBeVisible();
        await rowOf(page, '記事01').locator('[data-act=more]').click();
        await expect(menu).toBeVisible();
        await page.locator('#art-list-tools').click({ position: { x: 4, y: 4 } });
        await expect(menu).toBeHidden();
        await expect(page.locator('#publish-pages-modal')).toBeVisible();
        // 複製: 保存先に1件増える
        await rowOf(page, '記事02').locator('[data-act=more]').click();
        await menu.locator('[data-row-act=dup]').click();
        await expect.poll(async () => (await savedIds(page)).length).toBe(61);
        // 公開の取消: 確認のあと保存先で published=false
        await rowOf(page, '記事10').locator('[data-act=more]').click();
        await expect(menu.locator('[data-row-act=unpublish]')).toBeVisible();
        await menu.locator('[data-row-act=unpublish]').click();
        await expect(page.locator('.cfm-overlay')).toContainText('記事10');
        await page.click('.cfm-ok');
        await expect(page.locator('.toast', { hasText: '「記事10」の公開を取り消しました。' })).toBeVisible();
        await expect.poll(async () => (await saved(page, 'a10')).published).toBe(false);
        // 削除: 題つきの確認のあと保存先から消え、一覧は開いたまま
        await rowOf(page, '記事03').locator('[data-act=more]').click();
        await menu.locator('[data-row-act=del]').click();
        await expect(page.locator('.cfm-overlay')).toContainText('「記事03」を削除します。');
        await page.click('.cfm-ok');
        await expect.poll(() => savedIds(page)).not.toContain('a03');
        await expect(rowOf(page, '記事03')).toHaveCount(0);
        await expect(page.locator('#publish-pages-modal')).toBeVisible();
        // 記事を開いた時の ⋯ は残っている
        await rowOf(page, '記事04').locator('[data-act=edit]').click();
        await expect(page.locator('#art-more-btn')).toBeAttached();
    });

    // ---- ⑦ 選んでまとめて消す (イシュー#785 step6・切り替え bookshelf.flag.artListBulk) ----
    const few = () => sampleArticles().slice(0, 8); // a05 だけ公開中
    const cardOf = (page, id) => page.locator(`#art-list .pp-card[data-id="${id}"]`);
    const pick = async (page, ids) => { for (const id of ids) await cardOf(page, id).locator('.pp-card-art').click(); };
    const bulkCount = (page) => page.locator('#art-bulk-count');

    test('⑦a 公開中も選べる (削除は未公開だけに効く・#795 公開は公開中にも効く)。検索で絞っても選んだ数は残る。Esc・戻る・上の［選ぶ］は選ぶ状態だけやめる', async ({ page }) => {
        await boot(page, { articles: few() });
        const sel = page.locator('#art-list-select');
        await expect(sel).toHaveAttribute('aria-pressed', 'false');
        await expect(page.locator('#art-bulk-bar')).toBeHidden();
        await sel.click();
        await expect(sel).toHaveAttribute('aria-pressed', 'true');
        await expect(page.locator('#art-bulk-bar')).toBeVisible();
        await expect(bulkCount(page)).toHaveText('0本を選択中');
        await expect(page.locator('#art-bulk-delete')).toBeDisabled();
        await expect(page.locator('#art-list [data-act=more]')).toHaveCount(0); // 選ぶ間は ⋯ を出さない
        // 公開中の記事も選べる (step7・公開の取消の対象)。削除・公開は未公開だけに効くので押せず、公開の取消だけ押せる
        await expect(page.locator('#art-list .pp-card-check')).toHaveCount(8);
        await cardOf(page, 'a05').locator('.pp-card-art').click();
        await expect(bulkCount(page)).toHaveText('1本を選択中');
        await expect(page.locator('#art-bulk-delete')).toBeDisabled();
        await expect(page.locator('#art-bulk-publish')).toBeEnabled(); // #795: 公開中の再公開も［公開］で行う
        await expect(page.locator('#art-bulk-unpublish')).toBeEnabled();
        // イシュー#789: 説明の1行は未公開と公開中が混ざった時だけ出す (公開中だけ→出さない／混ざる→出す／片方を外す→出さない)
        const note = page.locator('#art-bulk-note');
        await expect(note).toBeHidden();
        await pick(page, ['a01']);
        await expect(bulkCount(page)).toHaveText('2本を選択中');
        await expect(note).toBeVisible();
        await expect(note).toContainText('取消は公開中の記事に効きます');
        await pick(page, ['a01']);
        await expect(note).toBeHidden();
        await cardOf(page, 'a05').locator('.pp-card-art').click();
        await expect(bulkCount(page)).toHaveText('0本を選択中');
        await expect(note).toBeHidden();
        // 絵を押すと選ぶ／外す (記事は開かない)
        await pick(page, ['a01', 'a02', 'a07']);
        await expect(bulkCount(page)).toHaveText('3本を選択中');
        await expect(page.locator('#art-back')).toBeHidden();
        await expect(cardOf(page, 'a02').locator('.pp-card-art')).toHaveAttribute('aria-pressed', 'true');
        await pick(page, ['a02']);
        await expect(bulkCount(page)).toHaveText('2本を選択中');
        // 検索で見えなくなっても数える。戻すと印も残っている
        await search(page, '雨の日', ['雨の日の読書']);
        await expect(bulkCount(page)).toHaveText('2本を選択中');
        await page.fill('#art-list-search', '');
        await expect(rows(page)).toHaveCount(8);
        await expect(page.locator('#art-list .pp-card.is-picked')).toHaveCount(2);
        // Esc は選ぶ状態だけやめる。入り直すと選んだ物は空
        await page.locator('#art-list-select').focus();
        await page.keyboard.press('Escape');
        await expect(page.locator('#art-bulk-bar')).toBeHidden();
        await expect(page.locator('#publish-pages-modal')).toBeVisible();
        await expect(page.locator('#art-list [data-act=more]')).toHaveCount(8);
        await sel.click();
        await expect(bulkCount(page)).toHaveText('0本を選択中');
        // 戻る
        await pick(page, ['a01']);
        await page.goBack();
        await expect(page.locator('#art-bulk-bar')).toBeHidden();
        await expect(page.locator('#publish-pages-modal')).toBeVisible();
        // #795: 帯に［×やめる］は無い＝上の［選ぶ］をもう一度押してやめる
        await sel.click();
        await expect(page.locator('#art-bulk-exit')).toBeHidden();
        await sel.click();
        await expect(page.locator('#art-bulk-bar')).toBeHidden();
        await expect(sel).toHaveAttribute('aria-pressed', 'false');
        // 一覧は戻る1回で閉じる (今の決裁を変えない)
        await page.goBack();
        await expect(page.locator('#publish-pages-modal')).toBeHidden();
        expect(await savedIds(page)).toHaveLength(8);
    });

    test('⑦b まとめて消す：確認は1回 (件数・題の先頭5件・ほか N件)。書き込みは1回で、保存先・絵の控えから消え、開き直しても戻らない', async ({ page }) => {
        await boot(page, { articles: few() });
        const ids = ['a01', 'a02', 'a03', 'a04', 'a06', 'a07'];
        // 絵の控えは画面に入ったカードを上から1枚ずつ作る (既定の並びは更新の新しい順＝先頭は消さない a08)。
        // 「控えが1件でもできた」で待つと a08 だけの時に読み、下の cachedBefore の確かめが揺れる (#895)＝消す記事の控えができるまで待つ
        await expect.poll(() => page.evaluate(async (ids) => (await window.PublishOgpCache.shared().keys()).filter((k) => ids.includes(k)), ids), { timeout: 15000 }).not.toEqual([]);
        const cachedBefore = await page.evaluate(async () => window.PublishOgpCache.shared().keys());
        await page.click('#art-list-select');
        await pick(page, ids);
        await expect(bulkCount(page)).toHaveText('6本を選択中');
        const before = await page.evaluate(() => window.writes779);
        await page.click('#art-bulk-delete');
        const dlg = page.locator('.cfm-overlay');
        await expect(dlg).toHaveCount(1);
        await expect(dlg).toContainText('6本の記事を削除します。');
        for (const t of ['記事01', '記事02', '記事03', '記事04', '記事06']) await expect(dlg).toContainText('・' + t);
        await expect(dlg).toContainText('ほか 1件');
        await expect(dlg).not.toContainText('雨の日の読書'); // 6件目 (a07) は「ほか」に入る
        await page.click('.cfm-ok');
        await expect(page.locator('.toast', { hasText: '6本の記事を削除しました。' })).toBeVisible();
        await expect(page.locator('.cfm-overlay')).toHaveCount(0); // 確認は1回だけ
        expect(await savedIds(page)).toEqual(['a05', 'a08']);
        expect((await page.evaluate(() => window.writes779)) - before).toBe(1);
        await expect(page.locator('#art-bulk-bar')).toBeHidden();
        await expect(page.locator('#art-list-select')).toHaveAttribute('aria-pressed', 'false');
        await expect(rows(page)).toHaveCount(2);
        expect(cachedBefore.some((k) => ids.includes(k))).toBe(true);
        await expect.poll(() => page.evaluate(async (ids) => (await window.PublishOgpCache.shared().keys()).filter((k) => ids.includes(k)), ids)).toEqual([]);
        // 開き直しても戻らない (保存先から読み直す)
        await page.click('#publish-pages-close');
        await expect(page.locator('#publish-pages-modal')).toBeHidden();
        await openList(page);
        await expect(rows(page)).toHaveCount(2);
        await expect(page.locator('#art-bulk-bar')).toBeHidden();
    });

    test('⑦c 保存先へ書けなかった時は何も消えず、選んだまま残る', async ({ page }) => {
        await boot(page, { articles: few() });
        await page.click('#art-list-select');
        await pick(page, ['a02', 'a03']);
        await page.evaluate(() => { window.failWrite779 = true; });
        await page.click('#art-bulk-delete');
        await page.click('.cfm-ok');
        await expect(page.locator('.toast', { hasText: '削除できませんでした' })).toBeVisible();
        await expect(rows(page)).toHaveCount(8);
        expect(await page.evaluate(() => window.bookshelf.publishArticleStore.articles().map((a) => a.id))).toEqual(few().map((a) => a.id)); // 順も元どおり
        expect(await savedIds(page)).toHaveLength(8);
        await expect(page.locator('#art-bulk-bar')).toBeVisible();
        await expect(bulkCount(page)).toHaveText('2本を選択中');
        await expect(page.locator('#art-list .pp-card.is-picked')).toHaveCount(2);
        // つながり直せば、そのままもう一度消せる
        await page.evaluate(() => { window.failWrite779 = false; });
        await page.click('#art-bulk-delete');
        await page.click('.cfm-ok');
        await expect(rows(page)).toHaveCount(6);
        expect(await savedIds(page)).toEqual(['a01', 'a04', 'a05', 'a06', 'a07', 'a08']);
    });

    // ---- ⑦f〜⑦h まとめて公開・公開の取消 (イシュー#785 step7)。公開の書き出しは _runPublishExport を差し替える (1件の公開と同じ道を通る) ----
    const stubExport = async (page, failOn = null) => {
        // 無料プランの同意とユーザー名は済んでいる事にする (1件の公開でも出る確認。ここで見たいのはまとめての流れ)
        await page.evaluate(() => {
            window.bookshelf.userData.settings = Object.assign({}, window.bookshelf.userData.settings, { ackFreeAffiliate: true });
            const cfg = JSON.parse(localStorage.getItem('bookshelf_sync') || '{}');
            localStorage.setItem('bookshelf_sync', JSON.stringify(Object.assign(cfg, { hub: Object.assign({}, cfg.hub, { username: 'u785' }) })));
        });
        await mockRunPublishExport(page, { ok: true, result: { siteUrl: 'https://example.invalid/', errors: [], articles: [] } }, { failOn });
    };

    test('⑦f 3件まとめて公開：確認は1回・内訳 (未公開2本・公開中1本) を書く・2件とも公開中になり選ぶ状態をやめる (#795)', async ({ page }) => {
        await boot(page, { articles: few() });
        await stubExport(page);
        await page.click('#art-list-select');
        await pick(page, ['a01', 'a02', 'a05']);
        await page.click('#art-bulk-publish');
        const dlg = page.locator('.cfm-overlay');
        await expect(dlg).toContainText('選んだ3本を公開します。');
        await expect(dlg).toContainText('未公開 2本を公開');
        await expect(dlg).toContainText('公開中 1本を再公開');
        await expect(dlg).not.toContainText('変更あり');
        await expect(dlg).toContainText('・記事01');
        // この stub は lastBuiltAt を書かない＝公開中の a05 は反映もれ扱いになる。未公開の2件の結果だけ見る
        await page.click('.cfm-ok');
        await expect(page.locator('.toast', { hasText: '公開中の1本を反映できませんでした（残りは選んだまま）。' })).toBeVisible();
        expect((await saved(page, 'a01')).published).toBe(true);
        expect((await saved(page, 'a02')).published).toBe(true);
        expect(await page.evaluate(() => window.publishExports)).toBe(3); // 記事ごとの道 (#896): 未公開の2件は1件ずつ・公開中の1件も1回 (選んだ記事だけを出す)
        await expect(bulkCount(page)).toHaveText('1本を選択中'); // 反映できなかった a05 だけ残る
    });

    test('⑦g まとめて公開の途中で失敗したら、そこで止めて「N件中M件」と出し、残りは選んだまま', async ({ page }) => {
        await boot(page, { articles: few() });
        await stubExport(page, 2);
        await page.click('#art-list-select');
        await pick(page, ['a01', 'a02', 'a03']);
        await page.click('#art-bulk-publish');
        await page.click('.cfm-ok');
        await expect(page.locator('.toast', { hasText: '3件中1件を公開し、「記事02」で止まりました（残りは選んだまま）。' })).toBeVisible();
        expect((await saved(page, 'a01')).published).toBe(true);
        expect((await saved(page, 'a02')).published).toBe(false);
        expect((await saved(page, 'a03')).published).toBe(false);
        expect(await page.evaluate(() => window.publishExports)).toBe(2); // 3件目は出さない
        await expect(page.locator('#art-bulk-bar')).toBeVisible();
        await expect(bulkCount(page)).toHaveText('2本を選択中');
    });

    test('⑦h まとめて公開の取消：対象は公開中だけ・確認は1回・取り消すと未公開になる', async ({ page }) => {
        const arts = few();
        Object.assign(arts[2], { published: true, publicId: 'pub03xxxxx', lastBuiltAt: arts[2].updatedAt + 1 });
        await boot(page, { articles: arts });
        await stubExport(page);
        await page.click('#art-list-select');
        await pick(page, ['a01', 'a03', 'a05']);
        await page.click('#art-bulk-unpublish');
        const dlg = page.locator('.cfm-overlay');
        await expect(dlg).toHaveCount(1);
        await expect(dlg).toContainText('2本の記事を公開サイトから削除します。（未公開の1本はそのままです）');
        await page.click('.cfm-ok');
        await expect(page.locator('.toast', { hasText: '2本の記事の公開を取り消しました。' })).toBeVisible();
        await expect(page.locator('.cfm-overlay')).toHaveCount(0); // 1件ずつの確認は出ない
        expect((await saved(page, 'a03')).published).toBe(false);
        expect((await saved(page, 'a05')).published).toBe(false);
        expect((await saved(page, 'a01')).published).toBe(false);
        await expect(page.locator('#art-bulk-bar')).toBeHidden();
    });

    test('⑦d 切り替え artListBulk 0 は［選ぶ］なし (ほかのボタンと ⋯ はそのまま)', async ({ page }) => {
        await boot(page, { articles: few(), bulkFlag: '0' });
        await expect(page.locator('#art-list-tag')).toBeVisible();
        await expect(page.locator('#art-list-select')).toBeHidden();
        await expect(page.locator('#art-bulk-bar')).toBeHidden();
        await expect(page.locator('#art-list [data-act=more]')).toHaveCount(8);
    });

    test('⑦e 390px で帯が横に溢れず、下まで送ると最後のカードを隠さない', async ({ page }) => {
        await boot(page, { articles: few() });
        await page.click('#art-list-select');
        await pick(page, ['a01']);
        const box = (sel) => page.locator(sel).evaluate((el) => { const r = el.getBoundingClientRect(); return { l: r.left, r: r.right, t: r.top, b: r.bottom }; });
        const bar = await box('#art-bulk-bar');
        expect(bar.l).toBeGreaterThanOrEqual(0);
        expect(bar.r).toBeLessThanOrEqual(390.5);
        expect(bar.b).toBeLessThanOrEqual(page.viewportSize().height + 0.5); // 送っていない時も画面の下に見えている
        expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
        for (const id of ['#art-bulk-count', '#art-bulk-all', '#art-bulk-delete']) { const b = await box(id); expect(b.l).toBeGreaterThanOrEqual(bar.l); expect(b.r).toBeLessThanOrEqual(bar.r + 0.5); }
        // 下まで送る (送る箱＝一覧の親の中で overflow が auto/scroll の物)
        await page.evaluate(() => {
            let el = document.getElementById('art-list');
            while (el && el !== document.body) { const oy = getComputedStyle(el).overflowY; if ((oy === 'auto' || oy === 'scroll') && el.scrollHeight > el.clientHeight) { el.scrollTop = el.scrollHeight; } el = el.parentElement; }
        });
        await expect.poll(async () => { const last = await page.locator('#art-list .pp-card').last().evaluate((el) => el.getBoundingClientRect().bottom); const b = await box('#art-bulk-bar'); return last <= b.t + 0.5; }).toBe(true);
    });

    // イシュー#789: px の絶対値は書かず、同じ実行の中の (a)(b)(c) を比べる (#748)
    test('⑦i 390px：ふだんの帯は2行・混ざった時だけ説明の1行が増える', async ({ page }) => {
        await boot(page, { articles: few() });
        await page.click('#art-list-select');
        const note = page.locator('#art-bulk-note');
        const box = (sel) => page.locator(sel).evaluate((el) => { const r = el.getBoundingClientRect(); return { l: r.left, r: r.right, t: r.top, b: r.bottom, h: r.height }; });
        const btns = ['#art-bulk-publish', '#art-bulk-unpublish', '#art-bulk-delete']; // #795: ［×やめる］は無い
        // (a) 未公開だけ＝説明なし・4つのボタンは1段・件数はボタンより上
        await pick(page, ['a01']);
        await expect(bulkCount(page)).toHaveText('1本を選択中');
        await expect(note).toBeHidden();
        const tops = [];
        for (const id of btns) tops.push((await box(id)).t);
        for (const t of tops) expect(Math.abs(t - tops[0])).toBeLessThanOrEqual(0.5);
        const btnTop = Math.min(...tops);
        // 件数はボタンと重ならない (ボタンの上の行か、同じ行の左)。どちらになるかは字の幅で決まる＝webkit は上の行・chromium は同じ行 (#789 step1 の実測)
        const cnt = await box('#art-bulk-count');
        expect(cnt.b <= btnTop + 0.5 || cnt.r <= (await box(btns[0])).l + 0.5).toBe(true);
        const barA = await box('#art-bulk-bar');
        // (b) 公開中を足して混ざる＝説明が出て、ボタンの下に1行ぶん増える。横には溢れない
        await cardOf(page, 'a05').locator('.pp-card-art').click();
        await expect(bulkCount(page)).toHaveText('2本を選択中');
        await expect(note).toBeVisible();
        const n = await box('#art-bulk-note');
        let btnBottom = 0;
        for (const id of btns) btnBottom = Math.max(btnBottom, (await box(id)).b);
        expect(n.t).toBeGreaterThanOrEqual(btnBottom - 0.5);
        const barB = await box('#art-bulk-bar');
        expect(barB.h).toBeGreaterThanOrEqual(barA.h + n.h - 0.5);
        const ov = await page.locator('#art-bulk-bar').evaluate((el) => ({ sw: el.scrollWidth, cw: el.clientWidth }));
        expect(ov.sw).toBeLessThanOrEqual(ov.cw);
        // (c) 公開中を外す＝(a) の高さへ戻る
        await cardOf(page, 'a05').locator('.pp-card-art').click();
        await expect(note).toBeHidden();
        await expect.poll(async () => Math.abs((await box('#art-bulk-bar')).h - barA.h)).toBeLessThanOrEqual(0.5);
    });

    test('⑧ 切り替え 0 は前の形 (検索の行なし・保存の順・行の ⋯ なし)', async ({ page }) => {
        await boot(page, { flag: '0' });
        await expect(rows(page)).toHaveCount(60);
        await expect.poll(() => titles(page)).toEqual(sampleArticles().map((a) => a.title));
        await expect(page.locator('#art-list-tools')).toBeHidden();
        await expect(page.locator('#art-list [data-act=more]')).toHaveCount(0);
    });

    test('⑨ 390px で検索・並べ替え・絞り込みが横に溢れず、見出しのボタンと重ならない', async ({ page }) => {
        await boot(page);
        await expect(page.locator('#art-list-tools')).toBeVisible();
        const r = await page.evaluate(() => {
            const rect = (el) => { const b = el.getBoundingClientRect(); return { l: b.left, r: b.right, t: b.top, b: b.bottom }; };
            const tools = [...document.querySelectorAll('#art-list-tools input, #art-list-tools select')].map(rect);
            const heads = ['#art-settings-open', '#art-head-more', '#art-new', '#publish-pages-close'].map((s) => document.querySelector(s)).filter((el) => el && el.getClientRects().length).map(rect); // #785: 格子の時は［公開の設定］が見出しの ⋯ に畳まれる
            return { vw: innerWidth, tools, heads };
        });
        expect(r.vw).toBe(390);
        for (const t of r.tools) {
            expect(t.l).toBeGreaterThanOrEqual(0);
            expect(t.r).toBeLessThanOrEqual(390);
            for (const h of r.heads) {
                const overlap = t.l < h.r && h.l < t.r && t.t < h.b && h.t < t.b;
                expect(overlap).toBe(false);
            }
        }
        // 行の ⋯ のメニューも画面の幅に収まる
        await rowOf(page, '記事01').locator('[data-act=more]').click();
        const m = await page.locator('#art-row-menu').boundingBox();
        expect(m.x).toBeGreaterThanOrEqual(0);
        expect(m.x + m.width).toBeLessThanOrEqual(390);
    });

    test('⑩ 変えない決裁: 一覧から開いて ← で一覧へ帰る', async ({ page }) => {
        await boot(page);
        await rowOf(page, '記事01').locator('[data-act=edit]').click();
        await expect(page.locator('#art-back')).toBeVisible();
        await page.click('#art-back');
        await expect(page.locator('#art-list')).toBeVisible();
        await expect(rows(page)).toHaveCount(60);
    });
});
