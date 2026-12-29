// イシュー#1040 (ハヘロ決裁 2026-12-28「プラグイン：A」): 記事の12色を選ぶ口を公式のプラグイン「記事の配色」(article-colors) へ出した。
// プラグインの状態ごとに、今ある記事の色が切り出す前と同じ事を、起動の読込から通して見る。
//   ① 有効 ② 切っている ③ 読み込みに失敗 ④ 古い版 ⑤ 保存先 ⑥ 公開済みの記事を公開し直す ⑦ 使っていた色の行 ⑧ 種まきの前後
// 比べる値は tests/fixtures/article-colors-1040.json (切り出す前のコードから取った物)。作り直さない。
// ⑤ 保存先を決めていない時は、記事を開く面が無い (一覧は空・［新規］は押せない)＝記事の色を見る道が無い。
//    開いている間に接続が外れた時は、エディタが開いたままなので、そこで色が同じ事を見る。
// OGP の絵は記事の配色によらず同じ色 (イシュー#1067・ADR-260)。ここでは一覧の絵が出る道を1色で通す。
import { readFileSync } from 'node:fs';
import { test, expect } from './helpers/test-base.js';
import { bootAppForTest } from './helpers/gate-setup.js';
import { createHubStateForTest, seedHubDataForTest, seedHubLoginForTest, mockHubForTest, waitForHubStartupForTest, hubStoreForTest } from './helpers/gate-hub.js';
import { samplePlugin, loadedPluginIds } from './helpers/plugin-store.js';
import { openSettingsByClick } from './helpers/settings.js';
import { openArtPreview, flushArtSaveAndRemote } from './helpers/art-editor.js';
import { mockSyncReady } from './helpers/sync.js';

const read = (p) => readFileSync(new URL(p, import.meta.url), 'utf8');
const BEFORE = JSON.parse(read('../fixtures/article-colors-1040.json'));
const ALL = BEFORE.keys;
const LEGACY = ALL.filter((k) => k !== 'reads-white');
const HUES = ['gold', 'aqua', 'lime', 'rose'];
const PLUGIN = 'article-colors';
const ARTICLES = 'private/publish/articles.json';
const OLD_DIR = '../fixtures/plugins/article-colors-0.0.1/';
const pageOf = (color) => BEFORE.colors[color].page;

const put = (hub, path, content) => { hub.seq += 1; hub.files.set(path, { content, etag: `"v${hub.seq}"` }); };
// 保存先に置くプラグインの姿
const STATES = {
    on: () => {},
    off: (hub) => put(hub, 'private/settings.json', JSON.stringify({ ...JSON.parse(hub.files.get('private/settings.json').content), disabledPlugins: [PLUGIN] })),
    broken: (hub) => {
        put(hub, `plugins/${PLUGIN}/manifest.json`, samplePlugin(PLUGIN)['manifest.json']);
        put(hub, `plugins/${PLUGIN}/index.js`, 'export function activate( {{{ こわれた字\n');
    },
    old: (hub) => { for (const f of ['manifest.json', 'index.js', '.seed']) put(hub, `plugins/${PLUGIN}/${f}`, read(OLD_DIR + f)); }
};

const article = (color, i) => ({
    id: `art-${color}`, title: `星屑の観測所 ${color}`, tags: ['架空の本'], sourceShelfId: null, adTag: null,
    blocks: [{ id: `t${i}`, type: 'text', markdown: '## 夜の観測\n\n星屑の観測所に住みこむ少女の一年を描いた、架空の本の感想の見本。' }],
    theme: { layout: 'book-a-shelf-a', color }, createdAt: 1760000000000 + i, updatedAt: 1760000000000 + i
});

async function boot(page, state, { colors = [], library = false, wait = true } = {}) {
    const hub = createHubStateForTest();
    seedHubDataForTest(hub);
    put(hub, ARTICLES, JSON.stringify({ articles: colors.map(article) }));
    STATES[state](hub);
    await seedHubLoginForTest(page, hub, { method: 'hub', library });
    await mockHubForTest(page, hub);
    await bootAppForTest(page);
    if (!wait) return hub;
    await waitForHubStartupForTest(page);
    // ほかの公式のプラグインが読まれた後の姿で見る。この色のプラグインは状態のとおり
    await expect.poll(() => loadedPluginIds(page)).toContain('smart-shelves');
    if (state === 'on' || state === 'old') await expect.poll(() => loadedPluginIds(page)).toContain(PLUGIN);
    else expect(await loadedPluginIds(page)).not.toContain(PLUGIN);
    return hub;
}

const card = (page, id) => page.locator(`#art-list .pp-card[data-id="${id}"]`);
async function openList(page) {
    const m = page.locator('#publish-pages-modal');
    if (!(await m.evaluate((el) => el.classList.contains('show')))) await page.evaluate(() => window.bookshelf.openPublishPagesModal());
    await expect(m).toHaveClass(/show/);
}
async function openArticle(page, id) {
    await openList(page);
    await card(page, id).locator('.pp-card-art').click();
    await expect(page.locator('#art-edit-view')).toBeVisible();
    await expect(page.frameLocator('#art-canvas-frame').locator('.article')).toBeVisible();
}
async function backToList(page) {
    await page.locator('#art-back').click();
    await expect(page.locator('#art-list-view')).toBeVisible();
}
async function openLook(page) {
    const edit = page.locator('#art-mode-edit');
    if (await edit.isVisible()) await edit.click();
    await expect(page.locator('#art-edit-view')).toHaveAttribute('data-art-mode', 'edit');
    await page.locator((await page.locator('#art-bar-look').isVisible()) ? '#art-bar-look' : '#art-look-btn').click();
    await expect(page.locator('#art-look-sheet')).toBeVisible();
}
async function closeLook(page) {
    await page.keyboard.press('Escape');
    await expect(page.locator('#art-look-sheet')).toBeHidden();
}

// 記事ページの色 (html の data-color と :root の変数の並び)
const colorOf = (html) => ({ dataColor: (/data-color="([^"]*)"/.exec(html) || [])[1], root: (/:root\{[^}]*\}/.exec(html) || [])[0] });
const frameColor = async (page, sel) => colorOf(await page.frameLocator(sel).locator('html').evaluate((el) => el.outerHTML).catch(() => ''));
const expectCanvas = (page, color) => expect.poll(() => frameColor(page, '#art-canvas-frame'), { message: `キャンバス ${color}` }).toEqual(pageOf(color));

const rows = (page) => page.locator('#art-look-sheet .art-lk-col').evaluateAll((els) => els.map((e) => ({
    id: e.dataset.lookId, label: e.querySelector('span:not(.art-lk-th)').firstChild.textContent, note: e.querySelector('small')?.textContent || '', on: e.getAttribute('aria-checked') === 'true'
})));
const row = (page, id) => page.locator(`#art-look-sheet .art-lk-col[data-look-id="${id}"]`);
const labelOf = (id) => BEFORE.list.find((x) => x.id === id).label;
const fullRows = (on) => ALL.map((id) => ({ id, label: labelOf(id), note: '', on: id === on }));
const KEPT = 'この記事で使っていた色';

// ハブに届いた記事ページ。path は <公開の id>/index.html なので、題で当てる
function siteColors(hub, titles) {
    const htmls = [...hub.site].filter(([p]) => p.endsWith('.html')).map(([, f]) => String(f.body));
    return Object.fromEntries(titles.map((c) => {
        const html = htmls.find((h) => h.includes('data-color=') && h.includes(`星屑の観測所 ${c}`));
        return [c, html ? colorOf(html) : null];
    }));
}
const expectedSite = (colors) => Object.fromEntries(colors.map((c) => [c, pageOf(c)]));

// 確かめの箱が出たら押して、cond が通るまで待つ
async function okUntil(page, cond) {
    await expect.poll(async () => {
        if (await page.locator('.cfm-box').isVisible()) await page.locator('.cfm-ok').click().catch(() => {});
        return cond();
    }, { timeout: 40_000 }).toBe(true);
}
async function pushAll(page, hub, colors) {
    await openList(page);
    await page.click('#art-list-select');
    await expect(page.locator('#art-bulk-bar')).toBeVisible();
    for (const c of colors) await card(page, `art-${c}`).locator('.pp-card-art').click();
    await page.click('#art-bulk-publish');
    await okUntil(page, () => Object.values(siteColors(hub, colors)).every(Boolean));
    await expect(page.locator('.toast', { hasText: `${colors.length}本をpushしました。` })).toBeVisible({ timeout: 20_000 });
}
async function pushRow(page, hub, id) {
    const before = (hub.publishes || []).length;
    await openList(page);
    await card(page, id).locator('[data-act="more"]').click();
    await page.locator('#art-row-menu [data-row-act="publish"]').click();
    await okUntil(page, () => (hub.publishes || []).length > before);
    await expect(page.locator('.toast', { hasText: 'pushしました' })).toBeVisible();
}
const savedColor = (hub, id) => hubStoreForTest(hub).readJSON(ARTICLES).articles.find((a) => a.id === id);

test.describe('① 有効', () => {
    test('13色が切り出す前と同じ並びと名前で出て、どれも選べる', async ({ page }) => {
        await boot(page, 'on', { colors: ['reads-white'] });
        await openArticle(page, 'art-reads-white');
        await openLook(page);
        expect(await rows(page)).toEqual(fullRows('reads-white'));
        await expect(page.locator('#art-look-sheet .art-lk-hint')).toHaveCount(0);
        for (const c of [...LEGACY, 'reads-white']) {
            await row(page, c).click();
            await expect(row(page, c)).toHaveAttribute('aria-checked', 'true');
            await expectCanvas(page, c);
        }
        expect(await rows(page)).toEqual(fullRows('reads-white'));
        // 札は、本体の色と同じ「標準」(画面に出ない欄が使う値)
        expect([...new Set(await page.evaluate(() => window.bookshelf._artThemeItems('color').map((x) => x.provider)))]).toEqual(['標準']);
    });
});

test.describe('② 切っている', () => {
    for (const hue of HUES) {
        const colors = LEGACY.filter((c) => c.startsWith(hue));
        test(`${hue}: 閲覧・プレビュー・見た目のシートの色と、題を直した後の保存の色が同じ`, async ({ page }) => {
            const hub = await boot(page, 'off', { colors });
            for (const c of colors) {
                await openArticle(page, `art-${c}`);
                await expectCanvas(page, c);
                await openArtPreview(page);
                await expect.poll(() => frameColor(page, '#pp-preview-frame'), { message: `プレビュー ${c}`, timeout: 15_000 }).toEqual(pageOf(c));
                await page.keyboard.press('Escape');
                await expect(page.locator('#pp-preview-modal')).not.toHaveClass(/show/);
                await openLook(page);
                // 別の記事を開くと、前の記事の色の行は残らない
                expect(await rows(page)).toEqual([
                    { id: 'reads-white', label: labelOf('reads-white'), note: '', on: false },
                    { id: c, label: labelOf(c), note: KEPT, on: true }
                ]);
                await expect(page.locator('#art-look-sheet .art-lk-hint')).toContainText('設定のプラグイン「記事の配色」で選べます');
                await closeLook(page);
                await page.fill('#art-title', `直した題 ${c}`);
                await flushArtSaveAndRemote(page);
                await expect.poll(() => { const a = savedColor(hub, `art-${c}`); return [a.title, a.theme.color]; }).toEqual([`直した題 ${c}`, c]);
                await backToList(page);
            }
        });
    }

    test('12色の記事をまとめて公開すると、ハブに届くページの色が同じ', async ({ page }) => {
        test.setTimeout(90_000);
        const hub = await boot(page, 'off', { colors: LEGACY });
        await pushAll(page, hub, LEGACY);
        expect(siteColors(hub, LEGACY)).toEqual(expectedSite(LEGACY));
    });

    test('一覧の絵が出て、その色は記事の配色によらず同じ', async ({ page }) => {
        await boot(page, 'off', { colors: ['gold-comp'] });
        await openList(page);
        const img = card(page, 'art-gold-comp').locator('.pp-card-art img').first();
        await expect.poll(() => img.evaluate((el) => el.complete && el.naturalWidth > 0).catch(() => false), { timeout: 15_000 }).toBe(true);
        const px = await img.evaluate(async (el) => {
            const c = document.createElement('canvas'); c.width = el.naturalWidth; c.height = el.naturalHeight;
            const x = c.getContext('2d'); x.drawImage(el, 0, 0);
            const n = new Map(); const d = x.getImageData(0, 0, c.width, c.height).data;
            for (let i = 0; i < d.length; i += 4) { const k = '#' + [d[i], d[i + 1], d[i + 2]].map((v) => v.toString(16).padStart(2, '0')).join(''); n.set(k, (n.get(k) || 0) + 1); }
            return [...n].sort((a, b) => b[1] - a[1])[0][0];
        });
        expect(px).toBe('#f6f5f1'); // 絵の地の色 (PublishOgpImage.COLORS.bg)
    });
});

test('③ 読み込みに失敗: 12色の記事をまとめて公開しても、ハブに届くページの色が同じ', async ({ page }) => {
    test.setTimeout(90_000);
    const hub = await boot(page, 'broken', { colors: LEGACY });
    await openArticle(page, 'art-rose-dark');
    await expectCanvas(page, 'rose-dark');
    await backToList(page);
    await pushAll(page, hub, LEGACY);
    expect(siteColors(hub, LEGACY)).toEqual(expectedSite(LEGACY));
});

test('④ 古い版: 足りない色の記事も同じ色のまま・「更新する」を押すと12色が選べる', async ({ page }) => {
    const hub = await boot(page, 'old', { colors: ['rose-comp'] });
    await openArticle(page, 'art-rose-comp');
    await expectCanvas(page, 'rose-comp');
    await openLook(page);
    expect((await rows(page)).map((r) => [r.id, r.note])).toEqual([['reads-white', ''], ['gold-dark', ''], ['gold-white', ''], ['gold-comp', ''], ['rose-comp', KEPT]]);
    await closeLook(page);
    await backToList(page);
    await pushRow(page, hub, 'art-rose-comp');
    expect(siteColors(hub, ['rose-comp'])).toEqual(expectedSite(['rose-comp']));
    await page.click('#publish-pages-close');
    await expect(page.locator('#publish-pages-modal')).not.toHaveClass(/show/);

    await openSettingsByClick(page, 'plugins-section');
    const pc = page.locator(`#plugin-list-section .plugin-card-v2[data-plugin-id="${PLUGIN}"]`);
    await expect(pc.locator('.plugin-update-badge')).toHaveText('更新あり');
    await pc.locator('.plugin-card-update').click();
    await expect(page.locator('.toast', { hasText: '「記事の配色」を更新しました' })).toBeVisible();
    await expect.poll(() => hub.files.get(`plugins/${PLUGIN}/index.js`).content).toBe(samplePlugin(PLUGIN)['index.js']);
    await page.goto('index.html');
    await page.reload();
    await waitForHubStartupForTest(page);
    await expect.poll(() => loadedPluginIds(page)).toContain(PLUGIN);
    await openArticle(page, 'art-rose-comp');
    await expectCanvas(page, 'rose-comp');
    await openLook(page);
    expect(await rows(page)).toEqual(fullRows('rose-comp'));
});

test('⑤ 開いている間に保存先との接続が外れても、記事の色は同じ', async ({ page }) => {
    await boot(page, 'off', { colors: ['aqua-dark'] });
    await openArticle(page, 'art-aqua-dark');
    await mockSyncReady(page, false);
    await openLook(page);
    await expectCanvas(page, 'aqua-dark');
    expect((await rows(page)).map((r) => [r.id, r.on])).toEqual([['reads-white', false], ['aqua-dark', true]]);
});

test('⑥ 公開済みの記事を、色が選べなくなった後に公開し直しても、ハブに届くページの色が同じ', async ({ page }) => {
    const hub = await boot(page, 'on', { colors: ['gold-comp'] });
    await pushRow(page, hub, 'art-gold-comp');
    const first = siteColors(hub, ['gold-comp']);
    expect(first).toEqual(expectedSite(['gold-comp']));
    STATES.off(hub);
    await page.goto('index.html');
    await page.reload();
    await waitForHubStartupForTest(page);
    await expect.poll(() => loadedPluginIds(page)).toContain('smart-shelves');
    expect(await loadedPluginIds(page)).not.toContain(PLUGIN);
    await openArticle(page, 'art-gold-comp');
    await openLook(page);
    await closeLook(page);
    await page.fill('#art-title', '星屑の観測所 gold-comp を読み直す');
    await flushArtSaveAndRemote(page);
    await backToList(page);
    hub.site.clear();
    await pushRow(page, hub, 'art-gold-comp');
    expect([...hub.site.values()].some((f) => String(f.body).includes('を読み直す'))).toBe(true);
    expect(siteColors(hub, ['gold-comp'])).toEqual(first);
});

test('⑦ 切っている時、Reads の色へ変えた後も使っていた色の行が残り、押すと戻る・別の記事には残らない', async ({ page }) => {
    const hub = await boot(page, 'off', { colors: ['lime-comp', 'reads-white'] });
    await openArticle(page, 'art-lime-comp');
    await openLook(page);
    await row(page, 'reads-white').click();
    await expectCanvas(page, 'reads-white');
    expect((await rows(page)).map((r) => [r.id, r.note, r.on])).toEqual([['reads-white', '', true], ['lime-comp', KEPT, false]]);
    await flushArtSaveAndRemote(page);
    await expect.poll(() => savedColor(hub, 'art-lime-comp').theme.color).toBe('reads-white');
    await row(page, 'lime-comp').click();
    await expectCanvas(page, 'lime-comp');
    await flushArtSaveAndRemote(page);
    await expect.poll(() => savedColor(hub, 'art-lime-comp').theme.color).toBe('lime-comp');
    await closeLook(page);
    await backToList(page);
    await openArticle(page, 'art-reads-white');
    await openLook(page);
    expect((await rows(page)).map((r) => r.id)).toEqual(['reads-white']);
});

test('⑧ 種まきが終わる前に開いたシートは1色でも、終わった後に開き直すと13色が並ぶ', async ({ page }) => {
    let release;
    const gate = new Promise((r) => { release = r; });
    await page.route('**/plugins-sample/article-colors/index.js*', async (route) => { await gate; await route.continue(); });
    await boot(page, 'on', { colors: ['gold-dark'], library: true, wait: false });
    await expect(async () => {
        await openList(page);
        await expect(card(page, 'art-gold-dark')).toBeVisible({ timeout: 1000 });
    }).toPass();
    await openArticle(page, 'art-gold-dark');
    await openLook(page);
    expect((await rows(page)).map((r) => r.id)).toEqual(['reads-white', 'gold-dark']);
    await expectCanvas(page, 'gold-dark');
    await closeLook(page);
    release();
    await expect.poll(() => loadedPluginIds(page)).toContain(PLUGIN);
    await expect(page.locator('#art-edit-view')).toBeVisible();
    await openLook(page);
    expect(await rows(page)).toEqual(fullRows('gold-dark'));
    await expectCanvas(page, 'gold-dark');
});
