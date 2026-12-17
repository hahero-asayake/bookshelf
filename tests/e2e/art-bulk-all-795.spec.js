// イシュー#795: 記事一覧のまとめ操作 (切り替え bookshelf.flag.artBulkAll・既定は新しい形)。
// ［すべて選択］(表示中だけ)・帯に［×やめる］が無い・まとめて［公開］は未公開・変更あり・公開中の全部に効く・下の［一括更新］を出さない。
// 場面×結果の表は scripts/verify/795-results.md。見本と開き方は art-list-tools-779.spec.js の型。
// 公開の書き出し (_runPublishExport) だけを差し替える＝1件の公開 (_artPublishArticle) は本物の道を通す。
// 差し替えは exporter と同じく「公開中の全記事の lastBuiltAt を今にする」(js/exporter.js の各記事の lastBuiltAt 更新)。
import { test, expect } from './helpers/test-base.js';
import { devices } from '@playwright/test';
import { mockSyncReady } from './helpers/sync.js';
import { pickArtListOption } from './helpers/art-list.js';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

// イシュー#896: この spec は今の道 (切り替え pubPerArticle '0'＝公開中の全記事を出し直す) の期待を守る。
// 記事ごとの道 ('1'・既定) の期待は tests/e2e/publish-independent-896.spec.js 側で見る。
test.beforeEach(async ({ page }) => {
    await page.addInitScript(() => { try { localStorage.setItem('bookshelf.flag.pubPerArticle', '0'); } catch (_) { /* noop */ } });
});

const here = dirname(fileURLToPath(import.meta.url));
const UD = readFileSync(join(here, '../fixtures/fixture-userdata.json'), 'utf-8');
const LIB = readFileSync(join(here, '../fixtures/fixture-library.json'), 'utf-8');
const ARTICLES_PATH = 'private/publish/articles.json';

const { defaultBrowserType: _ignored, ...iphone13 } = devices['iPhone 13'];
test.use(iphone13);

const BASE = Date.UTC(2026, 10, 1, 0, 0, 0);
const pad = (i) => String(i).padStart(2, '0');
// 5の倍数＝公開中 (変更なし)・10の倍数＝公開中で変更あり・ほか未公開。a07 だけ題が「雨の日の読書」
function sampleArticles(n = 60) {
    const out = [];
    for (let i = 1; i <= n; i++) {
        const a = {
            id: 'a' + pad(i), slug: 'a' + pad(i), publicId: null, title: '記事' + pad(i), tags: [],
            blocks: [{ id: 'b' + pad(i), type: 'text', markdown: '本文' }],
            theme: { layout: 'book-a-shelf-a', color: 'gold-white' }, sourceShelfId: null,
            published: false, createdAt: BASE + i * 60000, updatedAt: BASE + 10000000 + ((i * 37) % 60) * 60000, lastBuiltAt: null,
        };
        if (i % 5 === 0) { a.published = true; a.publicId = 'pub' + pad(i) + 'xxxxx'; a.lastBuiltAt = a.updatedAt + 1; }
        if (i % 10 === 0) a.lastBuiltAt = a.updatedAt - 1;
        out.push(a);
    }
    out[6].title = '雨の日の読書';
    return out;
}

async function boot(page, { flags = {}, articles = sampleArticles() } = {}) {
    await page.addInitScript(([u, l, fl]) => {
        for (const [k, v] of Object.entries(fl)) localStorage.setItem('bookshelf.flag.' + k, v);
        localStorage.setItem('virtualBookshelf_userData', u);
        localStorage.setItem('virtualBookshelf_library', l);
        localStorage.setItem('bookshelf_sync', JSON.stringify({ method: 'local', hub: { username: 'u795' } }));
    }, [UD, LIB, flags]);
    await page.goto('index.html');
    await expect.poll(() => page.evaluate(() => !!(window.bookshelf && window.bookshelf.userData))).toBe(true);
    await page.evaluate(([arts, path]) => {
        window.bookshelf.saveUserData = async () => {};
        if (window.HubAuth) window.HubAuth.renderSignInButton = () => {};
        window.bookshelf.userData.settings = Object.assign({}, window.bookshelf.userData.settings, { ackFreeAffiliate: true });
        const mem = new Map([[path, { articles: arts }]]);
        window.mem795 = mem;
        const ad = window.bookshelf.storage.adapter;
        ad.readJSON = async (p) => (mem.has(p) ? JSON.parse(JSON.stringify(mem.get(p))) : null);
        ad.writeJSON = async (p, d) => { mem.set(p, JSON.parse(JSON.stringify(d))); };
        // 書き出しの差し替え ((c) テスト用の差し込み・helpers/app-misc.js の mockRunPublishExport と同じ口): 回数を数え、
        // 公開中の全部の lastBuiltAt を今にする。failExport795 で毎回・failExportAt795=n で n 回目だけ失敗・holdExport795 で止める
        window.exports795 = 0;
        const bs = window.bookshelf;
        bs._runPublishExport = async () => {
            window.exports795++;
            if (window.holdExport795) await window.holdExport795;
            if (window.failExport795 || window.failExportAt795 === window.exports795) return { ok: false, error: 'offline', result: { errors: [] } };
            const now = Date.now();
            for (const a of bs.publishArticleStore.articles()) if (a.published) await bs.publishArticleStore.update(a.id, { lastBuiltAt: now });
            return { ok: true, result: { siteUrl: 'https://example.invalid/', errors: [], articles: [] } };
        };
    }, [articles, ARTICLES_PATH]);
    await mockSyncReady(page, true);
    await page.evaluate(() => window.bookshelf.openPublishPagesModal());
    await expect(page.locator('#publish-pages-modal')).toBeVisible();
}
const sel = (page) => page.locator('#art-list-select');
const bar = (page) => page.locator('#art-bulk-bar');
const allBtn = (page) => page.locator('#art-bulk-all');
const count = (page) => page.locator('#art-bulk-count');
const cardOf = (page, id) => page.locator(`#art-list .pp-card[data-id="${id}"]`);
const pick = async (page, ids) => { for (const id of ids) await cardOf(page, id).locator('.pp-card-art').click(); };
// 選んだ記事＝印の付いたカードの id (表示中の物だけ読める＝全部が見えている時に使う)
const picked = (page) => page.locator('#art-list .pp-card.is-picked').evaluateAll((els) => [...new Set(els.map((el) => el.dataset.id))].sort());
const stored = (page, id) => page.evaluate((id) => window.bookshelf.publishArticleStore.articles().find((a) => a.id === id) || null, id);
const shownCount = (page) => page.locator('#art-list .pp-card').count();

test.describe('記事一覧のまとめ操作 (イシュー#795)', () => {
    test('A1 60件ですべて選択→60本・［すべて解除］で0本。もう一度押すと外れる', async ({ page }) => {
        await boot(page);
        await sel(page).click();
        await expect(allBtn(page)).toBeVisible();
        await expect(allBtn(page)).toContainText('すべて選択');
        await expect(allBtn(page)).toHaveAttribute('aria-pressed', 'false');
        await allBtn(page).click();
        await expect(count(page)).toHaveText('60本を選択中');
        await expect(allBtn(page)).toContainText('すべて解除');
        await expect(allBtn(page)).toHaveAttribute('aria-pressed', 'true');
        expect(await picked(page)).toHaveLength(60);
        await allBtn(page).click();
        await expect(count(page)).toHaveText('0本を選択中');
        await expect(allBtn(page)).toContainText('すべて選択');
        await expect(page.locator('#art-list .pp-card.is-picked')).toHaveCount(0);
    });

    test('A2 検索・絞り込みで絞ってすべて選択＝表示中だけ。絞りを変えた2回目は足し合わさり、解除は表示中だけ', async ({ page }) => {
        await boot(page);
        await sel(page).click();
        // 検索で1件に絞る
        await page.fill('#art-list-search', '雨の日');
        await expect.poll(() => shownCount(page)).toBe(1);
        await allBtn(page).click();
        await expect(count(page)).toHaveText('1本を選択中');
        expect(await picked(page)).toEqual(['a07']);
        // 検索を消すと選択は残り、ラベルは［すべて選択］へ戻る
        await page.fill('#art-list-search', '');
        await expect.poll(() => shownCount(page)).toBe(60);
        await expect(count(page)).toHaveText('1本を選択中');
        await expect(allBtn(page)).toContainText('すべて選択');
        // 絞り込み（公開中＝12件）で2回目＝足し合わさって13本
        await pickArtListOption(page, 'filter', 'published');
        await expect.poll(() => shownCount(page)).toBe(12);
        await allBtn(page).click();
        await expect(count(page)).toHaveText('13本を選択中');
        await expect(allBtn(page)).toContainText('すべて解除');
        // 解除は表示中の12本だけ＝見えていない a07 は残る (件数に出る)
        await allBtn(page).click();
        await expect(count(page)).toHaveText('1本を選択中');
        // 絞り込み（未公開＝48件）
        await pickArtListOption(page, 'filter', 'unpublished');
        await expect.poll(() => shownCount(page)).toBe(48);
        await allBtn(page).click();
        await expect(count(page)).toHaveText('48本を選択中'); // a07 は未公開の48件に入る＝重ねて数えない
        await pickArtListOption(page, 'filter', 'all');
        await expect.poll(() => shownCount(page)).toBe(60);
        expect((await picked(page)).every((id) => Number(id.slice(1)) % 5 !== 0)).toBe(true);
        expect(await picked(page)).toHaveLength(48);
    });

    test('A4 タグの段：全部のタグでは同じ記事が2つの段に出ても1本と数え両方に印。1つのタグの段ではその段だけ', async ({ page }) => {
        const arts = sampleArticles(8);
        arts[0].tags = ['x', 'y']; arts[1].tags = ['x'];
        await boot(page, { articles: arts });
        await sel(page).click();
        await page.click('#art-list-tag');
        await expect(page.locator('#art-list .pp-card[data-id="a01"]')).toHaveCount(2);
        await allBtn(page).click();
        await expect(count(page)).toHaveText('8本を選択中');
        await expect(page.locator('#art-list .pp-card.is-picked[data-id="a01"]')).toHaveCount(2);
        await allBtn(page).click();
        await expect(count(page)).toHaveText('0本を選択中');
        // 1つのタグ (y＝a01 だけ) の段
        await page.locator('#art-list .pp-tag-head-btn[data-tag="y"]').click();
        await expect.poll(() => shownCount(page)).toBe(1);
        await allBtn(page).click();
        await expect(count(page)).toHaveText('1本を選択中');
        expect(await picked(page)).toEqual(['a01']);
        // 全部のタグへ戻ると a01 は両方の段に印
        await page.locator('#art-list [data-tag-all]').click();
        await expect(page.locator('#art-list .pp-card.is-picked[data-id="a01"]')).toHaveCount(2);
        await expect(count(page)).toHaveText('1本を選択中');
    });

    test('A3 表示0件では［すべて選択］を押せない', async ({ page }) => {
        await boot(page);
        await sel(page).click();
        await page.fill('#art-list-search', 'zzzz当たらない語');
        await expect.poll(() => shownCount(page)).toBe(0);
        await expect(allBtn(page)).toBeDisabled();
        await page.fill('#art-list-search', '');
        await expect(allBtn(page)).toBeEnabled();
    });

    test('B 帯に［×やめる］は無い。上の［選ぶ］・Esc・戻るでやめ、入り直すと選択は空', async ({ page }) => {
        await boot(page, { articles: sampleArticles(8) });
        await sel(page).click();
        await expect(bar(page)).toBeVisible();
        await expect(page.locator('#art-bulk-exit')).toBeHidden();
        // 上の［選ぶ］
        await pick(page, ['a01', 'a02']);
        await expect(count(page)).toHaveText('2本を選択中');
        await sel(page).click();
        await expect(bar(page)).toBeHidden();
        await expect(sel(page)).toHaveAttribute('aria-pressed', 'false');
        await sel(page).click();
        await expect(count(page)).toHaveText('0本を選択中');
        // Esc
        await allBtn(page).click();
        await expect(count(page)).toHaveText('8本を選択中');
        await sel(page).focus();
        await page.keyboard.press('Escape');
        await expect(bar(page)).toBeHidden();
        await expect(page.locator('#publish-pages-modal')).toBeVisible();
        // 戻る
        await sel(page).click();
        await expect(count(page)).toHaveText('0本を選択中');
        await pick(page, ['a03']);
        await page.goBack();
        await expect(bar(page)).toBeHidden();
        await expect(page.locator('#publish-pages-modal')).toBeVisible();
        await sel(page).click();
        await expect(count(page)).toHaveText('0本を選択中');
    });

    test('C1 3種混ざり：確認の箱に内訳3行と題、書き出しは未公開の分だけ。押す間は「公開しています…」、終わると全部公開中になり選ぶ状態をやめる', async ({ page }) => {
        await boot(page, { articles: sampleArticles(12) });
        await sel(page).click();
        await pick(page, ['a01', 'a10', 'a05']);
        await expect(page.locator('#art-bulk-publish')).toBeEnabled();
        await page.click('#art-bulk-publish');
        const dlg = page.locator('.cfm-overlay');
        await expect(dlg).toHaveCount(1);
        await expect(dlg).toContainText('選んだ3本を公開します。');
        await expect(dlg).toContainText('未公開 1本を公開');
        await expect(dlg).toContainText('変更あり 1本の変更を公開');
        await expect(dlg).toContainText('公開中 1本を再公開');
        for (const t of ['記事01', '記事10', '記事05']) await expect(dlg).toContainText('・' + t);
        const t0 = await page.evaluate(() => { window.holdExport795 = new Promise((r) => { window.releaseExport795 = r; }); return Date.now(); });
        await page.click('.cfm-ok');
        await expect(page.locator('#art-bulk-publish')).toContainText('公開しています…');
        await expect(page.locator('#art-bulk-publish')).toBeDisabled();
        await page.evaluate(() => window.releaseExport795());
        await expect(page.locator('.toast', { hasText: '公開しました。' })).toBeVisible();
        expect(await page.evaluate(() => window.exports795)).toBe(1); // 未公開1本＝1回 (公開中の分の足しは無い)
        expect((await stored(page, 'a01')).published).toBe(true);
        for (const id of ['a01', 'a05', 'a10']) expect((await stored(page, id)).lastBuiltAt).toBeGreaterThanOrEqual(t0);
        await expect(bar(page)).toBeHidden();
        await expect(sel(page)).toHaveAttribute('aria-pressed', 'false');
        // 変更ありの印が消える (a10 は反映された)
        await expect.poll(() => page.evaluate(() => { const a = window.bookshelf.publishArticleStore.articles().find((x) => x.id === 'a10'); return window.PublishArticleList.isStale(a); })).toBe(false);
    });

    test('C2 未公開 2本＝書き出し2回。変更ありだけ・公開中だけ＝1回 (0本の行は出ない・一括更新の代わり)', async ({ page }) => {
        await boot(page, { articles: sampleArticles(12) });
        await sel(page).click();
        await pick(page, ['a01', 'a02']);
        await page.click('#art-bulk-publish');
        const dlg = page.locator('.cfm-overlay');
        await expect(dlg).toContainText('未公開 2本を公開');
        await expect(dlg).not.toContainText('変更あり');
        await expect(dlg).not.toContainText('再公開');
        await page.click('.cfm-ok');
        await expect(page.locator('.toast', { hasText: '公開しました。' })).toBeVisible();
        expect(await page.evaluate(() => window.exports795)).toBe(2);
        // 変更ありだけ (a10) → 1回
        await page.evaluate(async () => { await window.bookshelf.publishArticleStore.update('a10', { updatedAt: Date.now() + 1000 }); window.exports795 = 0; });
        await sel(page).click();
        await pick(page, ['a10']);
        await page.click('#art-bulk-publish');
        await expect(dlg).toContainText('変更あり 1本の変更を公開');
        await expect(dlg).not.toContainText('未公開');
        await page.click('.cfm-ok');
        await expect.poll(() => page.evaluate(() => window.exports795)).toBe(1);
        await expect(bar(page)).toBeHidden();
        // 公開中 (変更なし) だけ → 1回
        await page.evaluate(() => { window.exports795 = 0; });
        await sel(page).click();
        await pick(page, ['a05']);
        await page.click('#art-bulk-publish');
        await expect(dlg).toContainText('公開中 1本を再公開');
        await page.click('.cfm-ok');
        await expect.poll(() => page.evaluate(() => window.exports795)).toBe(1);
        await expect(bar(page)).toBeHidden();
    });

    test('C3 キャンセルでは何も変わらない。公開中だけで書き出しが失敗すると選んだまま残る', async ({ page }) => {
        await boot(page, { articles: sampleArticles(12) });
        await sel(page).click();
        await pick(page, ['a01', 'a05']);
        await page.click('#art-bulk-publish');
        await page.click('.cfm-cancel');
        await expect(page.locator('.cfm-overlay')).toHaveCount(0);
        expect(await page.evaluate(() => window.exports795)).toBe(0);
        expect((await stored(page, 'a01')).published).toBe(false);
        await expect(count(page)).toHaveText('2本を選択中');
        // 公開中だけ・書き出し失敗
        await pick(page, ['a01']);
        await page.evaluate(() => { window.failExport795 = true; });
        await page.click('#art-bulk-publish');
        await page.click('.cfm-ok');
        await expect.poll(() => page.evaluate(() => window.exports795)).toBe(1);
        await expect(page.locator('#art-bulk-publish')).toBeEnabled();
        await expect(bar(page)).toBeVisible();
        await expect(count(page)).toHaveText('1本を選択中');
    });

    test('C4 未公開の途中で失敗したら止めて件数と題、残りは選んだまま', async ({ page }) => {
        await boot(page, { articles: sampleArticles(12) });
        await sel(page).click();
        await pick(page, ['a01', 'a02', 'a05']);
        await page.evaluate(() => { window.failExportAt795 = 2; });
        await page.click('#art-bulk-publish');
        await page.click('.cfm-ok');
        await expect(page.locator('.toast', { hasText: '2件中1件を公開し、「記事02」で止まりました（残りは選んだまま）。' })).toBeVisible();
        expect((await stored(page, 'a01')).published).toBe(true);
        expect((await stored(page, 'a02')).published).toBe(false);
        await expect(bar(page)).toBeVisible();
        expect(await picked(page)).toContain('a02');
        expect(await picked(page)).not.toContain('a01');
    });

    test('[今の道] D すべて選択の後でも、削除は未公開だけ・公開の取消は公開中だけを数える', async ({ page }) => {
        await boot(page, { articles: sampleArticles(12) });
        await sel(page).click();
        await allBtn(page).click();
        await expect(count(page)).toHaveText('12本を選択中');
        await page.click('#art-bulk-delete');
        await expect(page.locator('.cfm-overlay')).toContainText('10本の記事を削除します。');
        await page.click('.cfm-cancel');
        await page.click('#art-bulk-unpublish');
        await expect(page.locator('.cfm-overlay')).toContainText('2本の記事を公開サイトから削除します。');
        await page.click('.cfm-cancel');
        await expect(page.locator('.cfm-overlay')).toHaveCount(0);
        expect(await page.evaluate(() => window.bookshelf.publishArticleStore.articles().length)).toBe(12);
    });

    test('E 新しい形では下の［一括更新］が出ない。artBulkAll・artListBulk・artListTools が 0 なら出て動く', async ({ page }) => {
        await boot(page, { articles: sampleArticles(12) });
        await expect(page.locator('#art-list-foot')).toBeHidden();
        for (const flags of [{ artBulkAll: '0' }, { artListBulk: '0' }, { artListTools: '0' }]) {
            const p2 = await page.context().newPage();
            await boot(p2, { articles: sampleArticles(12), flags });
            await expect(p2.locator('#art-list-foot')).toBeVisible();
            await expect(p2.locator('#art-republish-all')).toBeVisible();
            await p2.click('#art-republish-all');
            await expect.poll(() => p2.evaluate(() => window.exports795)).toBe(1);
            await p2.close();
        }
    });

    test('F 切り替え artBulkAll 0 は前の形 (［×やめる］あり・すべて選択なし・［公開］は未公開だけ・説明の文は前のまま)', async ({ page }) => {
        await boot(page, { articles: sampleArticles(8), flags: { artBulkAll: '0' } });
        await sel(page).click();
        await expect(page.locator('#art-bulk-exit')).toBeVisible();
        await expect(allBtn(page)).toBeHidden();
        await pick(page, ['a05']);
        await expect(page.locator('#art-bulk-publish')).toBeDisabled();
        await pick(page, ['a01']);
        await expect(page.locator('#art-bulk-note')).toHaveText('公開と削除は未公開の記事に、公開の取消は公開中の記事に効きます。');
        await page.click('#art-bulk-exit');
        await expect(bar(page)).toBeHidden();
    });

    // px の絶対値は書かず、同じ実行の中の要素どうしで比べる (#748)
    test('G1 390px：件数・すべて選択・操作の揃い、横のはみ出し0、アイコン＋ラベル、新しい説明の文', async ({ page }) => {
        await boot(page, { articles: sampleArticles(8) });
        await sel(page).click();
        await pick(page, ['a01', 'a05']);
        await expect(page.locator('#art-bulk-note')).toHaveText('削除は未公開、取消は公開中の記事に効きます。');
        const box = (s) => page.locator(s).evaluate((el) => { const r = el.getBoundingClientRect(); return { l: r.left, r: r.right, t: r.top, b: r.bottom, h: r.height }; });
        const btns = ['#art-bulk-tag', '#art-bulk-publish', '#art-bulk-unpublish', '#art-bulk-delete'];
        const vis = [];
        for (const id of btns) if (await page.locator(id).isVisible()) vis.push(id);
        expect(vis.length).toBeGreaterThanOrEqual(3);
        const c = await box('#art-bulk-count'); const a = await box('#art-bulk-all'); const n = await box('#art-bulk-note');
        const bb = []; for (const id of vis) bb.push(await box(id));
        // 1行目 (件数・すべて選択) は操作の行より上
        const rowTop = Math.min(...bb.map((x) => x.t));
        expect(c.b).toBeLessThanOrEqual(rowTop + 0.5);
        expect(a.b).toBeLessThanOrEqual(rowTop + 0.5);
        // 操作は1段・高さ1種類
        for (const x of bb) { expect(Math.abs(x.t - bb[0].t)).toBeLessThanOrEqual(0.5); expect(Math.abs(x.h - bb[0].h)).toBeLessThanOrEqual(0.5); }
        // 左端：件数＝操作の左端＝説明の左端。右端：すべて選択＝操作の右端
        expect(Math.abs(c.l - bb[0].l)).toBeLessThanOrEqual(1);
        expect(Math.abs(n.l - c.l)).toBeLessThanOrEqual(1);
        expect(Math.abs(a.r - bb[bb.length - 1].r)).toBeLessThanOrEqual(1);
        // 説明は操作の下
        expect(n.t).toBeGreaterThanOrEqual(Math.max(...bb.map((x) => x.b)) - 0.5);
        // はみ出し0・字が切れない
        expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
        for (const id of ['#art-bulk-all', ...vis]) {
            const o = await page.locator(id).evaluate((el) => ({ sw: el.scrollWidth, cw: el.clientWidth, svg: !!el.querySelector('svg'), txt: el.textContent.trim() }));
            expect(o.sw).toBeLessThanOrEqual(o.cw + 0.5);
            expect(o.svg).toBe(true);
            expect(o.txt.length).toBeGreaterThan(0);
        }
        const ov = await bar(page).evaluate((el) => ({ sw: el.scrollWidth, cw: el.clientWidth }));
        expect(ov.sw).toBeLessThanOrEqual(ov.cw);
    });
});

test.describe('記事一覧のまとめ操作 PC 1280 (イシュー#795)', () => {
    test.use({ viewport: { width: 1280, height: 800 }, isMobile: false, hasTouch: false, deviceScaleFactor: 1,
        userAgent: 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36' });
    test('G2 PC 全画面：帯は1行 (件数・すべて選択・操作が同じ段)・はみ出し0', async ({ page }) => {
        await boot(page, { articles: sampleArticles(8) });
        await sel(page).click();
        await pick(page, ['a01']);
        const box = (s) => page.locator(s).evaluate((el) => { const r = el.getBoundingClientRect(); return { t: r.top, b: r.bottom }; });
        const items = [await box('#art-bulk-count'), await box('#art-bulk-all'), await box('#art-bulk-publish'), await box('#art-bulk-delete')];
        expect(Math.max(...items.map((x) => x.t))).toBeLessThan(Math.min(...items.map((x) => x.b)));
        expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(1280);
        await expect(page.locator('#art-bulk-exit')).toBeHidden();
        await expect(page.locator('#art-list-foot')).toBeHidden();
    });
});
