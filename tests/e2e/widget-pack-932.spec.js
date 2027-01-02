// イシュー#932: ピン留めメモ (pinned-memo) を本体から標準機能 widget-pack (0.4.0) へ移した。その移行を起動の読込から通す。
// - 本体のピン留めメモを置いて本文がある端末で、保存先の widget-pack が古い版 (0.3.0) の間は、カードは出ないが
//   ホームの並びの行 (home.widgets) と端末の本文 (bookshelf_pinnedMemo_v1) は残る。設定の「更新する」を押すと、
//   同じ位置・同じ大きさ・同じ本文で出て、保存先のファイル (plugins/widget-pack/data/pinned-memo.json) に本文が入る。
// - 2台: 片方で書いた本文がもう片方に出る／両方で書いた時は両方残る。
// - widget-pack を切っても行と本文は残り、戻すと同じ本文で出る。
// - 保存先が無い (決めていない) 間はカードは出ないが、端末の本文は残る。保存先を決めると出る。
// 「打って 400ms 待たずに離れても残る」は memo-leave-flush.spec.js の M3・M4 が見る。
// 古い版の見本は tests/fixtures/widget-pack-0.3.0/ (fb0786c3 の plugins-sample/widget-pack をそのまま固めた物)。
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import { test, expect, blockExternalForTest } from './helpers/test-base.js';
import { openSettingsByClick, escapeOutOfSettings, pressOnPluginPage } from './helpers/settings.js';
import { bootWithPluginStore, loadedPluginIds, samplePlugin } from './helpers/plugin-store.js';
import { writePinnedMemo } from './helpers/pinned-memo.js';
import { waitForHubStartupForTest } from './helpers/gate-hub.js';
import { bootAppForTest } from './helpers/gate-setup.js';
import { createMockGitHubForTest, seedGitHubDataForTest, seedGitHubLoginForTest, mockGitHubForTest, putGitHubFilesForTest, readGitHubFileForTest } from './helpers/gate-github.js';

const here = (rel) => fileURLToPath(new URL(rel, import.meta.url));
const OLD = {
    'manifest.json': readFileSync(here('../fixtures/widget-pack-0.3.0/manifest.json'), 'utf8'),
    'index.js': readFileSync(here('../fixtures/widget-pack-0.3.0/index.js'), 'utf8'),
};
const sha = (t) => 'sha256:' + createHash('sha256').update(t, 'utf8').digest('hex');
const OLD_PACK = { ...OLD, '.seed': JSON.stringify({ version: '0.3.0', files: { 'manifest.json': sha(OLD['manifest.json']), 'index.js': sha(OLD['index.js']) } }, null, 2) };

const MEMO_KEY = 'bookshelf_pinnedMemo_v1';
const REMOTE = 'plugins/widget-pack/data/pinned-memo.json';
const WIDGETS = [{ id: 'counter-total', span: 3 }, { id: 'pinned-memo', span: 6 }, { id: 'today-pick', span: 3 }];
const layoutFiles = (widgets = WIDGETS) => ({ 'private/main.json': JSON.stringify({ home: { widgets } }) });

const memoBox = (page) => page.locator('#dashboard-grid textarea.widget-pinned-memo');
// #978: 本文が在る時は読む表示 (Markdown) が出て欄は隠れる。カードが出たかは包みで見る・書く時は「編集」を押してから
const memoWrap = (page) => page.locator('#dashboard-grid .wp-pm');
async function fillMemo(page, text) {
    // 0.7.0 は面 (#md-face) で書く・古い版はカードの中の欄 (イシュー#990)
    await writePinnedMemo(page, page.locator('#dashboard-grid .dashboard-widget[data-widget-id^="pinned-memo"]').first(), text);
}
const pluginCard = (page, id) => page.locator(`#plugin-list-section .plugin-row[data-plugin-id="${id}"]`);
const readLocal = (page, key) => page.evaluate((k) => localStorage.getItem(k), key);
const remoteText = (mock) => { const t = mock.store.get(REMOTE); return t ? JSON.parse(t).text : null; };
const storedRows = (mock) => (JSON.parse(mock.store.get('private/main.json') || '{}').home || {}).widgets || [];
const startupDone = (page) => expect.poll(() => page.evaluate(() => Array.isArray(window.bookshelf?.pluginLoader?.standardUpdates)), { timeout: 30_000 }).toBe(true);
/** ホームに並ぶカード: [id, 大きさの class] */
const cards = (page) => page.locator('#dashboard-grid .dashboard-widget').evaluateAll((cs) => cs.map((c) =>
    [String(c.dataset.widgetId || '').split('#')[0], (c.className.match(/\bspan-\d+\b/) || [''])[0]]));

/** 最初に開いた時の1回だけ、端末に前からの本文 (と印) を置く (再読込では置き直さない) */
async function seedLocalOnce(page, { text, base } = {}) {
    await page.addInitScript(([key, t, b]) => {
        if (sessionStorage.getItem('seeded932')) return;
        sessionStorage.setItem('seeded932', '1');
        if (t != null) localStorage.setItem(key, t);
        if (b != null) localStorage.setItem('bookshelf_pinnedMemo_sync_v1', JSON.stringify({ v: 1, base: b }));
    }, [MEMO_KEY, text ?? null, base ?? null]);
}

test.use({ viewport: { width: 1280, height: 900 } });

test('M1 (ハブ) 保存先の widget-pack が古い版の間は出ないが行と本文は残り、「更新する」で同じ位置・大きさ・本文で出て保存先にも入る', async ({ page }) => {
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await seedLocalOnce(page, { text: '前からの本文' });
    const mock = await bootWithPluginStore(page, { plugins: { 'widget-pack': OLD_PACK }, files: layoutFiles() });
    await waitForHubStartupForTest(page);
    await startupDone(page);
    await expect.poll(() => loadedPluginIds(page)).toContain('widget-pack');

    // 古い版の間: カードは出ない・行と本文は残る
    await expect(memoBox(page)).toHaveCount(0);
    expect((await cards(page)).map(([id]) => id)).toEqual(['counter-total', 'today-pick']);
    expect(storedRows(mock).map((w) => w.id)).toEqual(['counter-total', 'pinned-memo', 'today-pick']);
    expect(await readLocal(page, MEMO_KEY)).toBe('前からの本文');
    expect(mock.store.has(REMOTE)).toBe(false);

    // 設定 → プラグイン → widget-pack の「更新する」
    await openSettingsByClick(page, 'plugins-section');
    const pc = pluginCard(page, 'widget-pack');
    await expect(pc.locator('.plugin-update-badge')).toHaveText('更新あり');
    await pressOnPluginPage(page, 'widget-pack', 'update');
    await expect(page.locator('.toast', { hasText: 'を更新しました' })).toBeVisible();
    await expect.poll(() => mock.store.get('plugins/widget-pack/index.js')).toBe(samplePlugin('widget-pack')['index.js']);
    await page.keyboard.press('Escape');

    // 同じ位置・同じ大きさ・同じ本文で出る。保存先のファイルに本文が入る
    await expect(memoWrap(page)).toBeVisible({ timeout: 20_000 });
    await expect(memoBox(page)).toHaveValue('前からの本文');
    expect(await cards(page)).toEqual([['counter-total', 'span-3'], ['pinned-memo', 'span-6'], ['today-pick', 'span-3']]);
    await expect.poll(() => remoteText(mock), { timeout: 20_000 }).toBe('前からの本文');
    expect(storedRows(mock).map((w) => w.id)).toEqual(['counter-total', 'pinned-memo', 'today-pick']);
    expect(errors).toEqual([]);
});

test('M1 (GitHub) 保存先の widget-pack が古い版の間は出ないが行と本文は残り、「更新する」で同じ位置・大きさ・本文で出て保存先にも入る', async ({ page }) => {
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    const gh = createMockGitHubForTest();
    seedGitHubDataForTest(gh);
    putGitHubFilesForTest(gh, {
        ...Object.fromEntries(Object.entries(OLD_PACK).map(([k, v]) => [`plugins/widget-pack/${k}`, v])),
        ...layoutFiles(),
    });
    await seedLocalOnce(page, { text: '前からの本文 (GitHub)' });
    await seedGitHubLoginForTest(page, gh);
    await mockGitHubForTest(page, gh);
    await bootAppForTest(page);
    await waitForHubStartupForTest(page);
    await startupDone(page);
    await expect.poll(() => loadedPluginIds(page)).toContain('widget-pack');
    const rows = () => (JSON.parse(readGitHubFileForTest(gh, 'private/main.json') || '{}').home || {}).widgets || [];
    const remote = () => { const t = readGitHubFileForTest(gh, REMOTE); return t ? JSON.parse(t).text : null; };

    await expect(memoBox(page)).toHaveCount(0);
    expect(rows().map((w) => w.id)).toEqual(['counter-total', 'pinned-memo', 'today-pick']);
    expect(await readLocal(page, MEMO_KEY)).toBe('前からの本文 (GitHub)');
    expect(remote()).toBe(null);

    await openSettingsByClick(page, 'plugins-section');
    const pc = pluginCard(page, 'widget-pack');
    await expect(pc.locator('.plugin-update-badge')).toHaveText('更新あり');
    await pressOnPluginPage(page, 'widget-pack', 'update');
    await expect(page.locator('.toast', { hasText: 'を更新しました' })).toBeVisible();
    await expect.poll(() => readGitHubFileForTest(gh, 'plugins/widget-pack/index.js'), { timeout: 20_000 }).toBe(samplePlugin('widget-pack')['index.js']);
    await page.keyboard.press('Escape');

    await expect(memoWrap(page)).toBeVisible({ timeout: 20_000 });
    await expect(memoBox(page)).toHaveValue('前からの本文 (GitHub)');
    expect(await cards(page)).toEqual([['counter-total', 'span-3'], ['pinned-memo', 'span-6'], ['today-pick', 'span-3']]);
    await expect.poll(remote, { timeout: 20_000 }).toBe('前からの本文 (GitHub)');
    expect(rows().map((w) => w.id)).toEqual(['counter-total', 'pinned-memo', 'today-pick']);
    expect(errors).toEqual([]);
});

test('M2 2台: 片方で書いた本文がもう片方に出る。両方で書いた時は両方残る', async ({ browser }) => {
    // 1台目で書く (画面から打つ) → 保存先に届く
    const ctxA = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    await blockExternalForTest(ctxA);
    const a = await ctxA.newPage();
    const mockA = await bootWithPluginStore(a, { files: layoutFiles() });
    await waitForHubStartupForTest(a);
    await expect(memoWrap(a)).toBeVisible({ timeout: 20_000 });
    await fillMemo(a, '1台目で書いた');
    await expect.poll(() => remoteText(mockA), { timeout: 20_000 }).toBe('1台目で書いた');

    // 2台目 (端末の本文なし) を同じ保存先の中身で開く → 同じ本文が出る
    const shared = Object.fromEntries([...mockA.store.entries()].filter(([k]) => !k.startsWith('private/library') && !k.startsWith('private/bookshelves') && k !== 'private/notes.json'));
    const ctxB = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    await blockExternalForTest(ctxB);
    const b = await ctxB.newPage();
    const mockB = await bootWithPluginStore(b, { files: shared });
    await waitForHubStartupForTest(b);
    await expect(memoBox(b)).toHaveValue('1台目で書いた', { timeout: 20_000 });

    // 2台目で書いて届いた後、1台目は前の本文のまま打ち足す (2台目の分を読む前) → 1台目の保存先を2台目の物にして送ると両方残る
    await fillMemo(b, '1台目で書いた\n2台目で足した');
    await expect.poll(() => remoteText(mockB), { timeout: 20_000 }).toBe('1台目で書いた\n2台目で足した');
    mockA.store.set(REMOTE, mockB.store.get(REMOTE)); // 2台目が書いた物が1台目の保存先にも在る (同じ保存先の形)
    await fillMemo(a, '1台目で書いた\n1台目で足した');
    await expect.poll(() => remoteText(mockA), { timeout: 20_000 }).toContain('1台目で足した');
    const merged = remoteText(mockA);
    expect(merged).toContain('2台目で足した');
    expect(merged).toContain('別の端末で書いた分');
    await expect(memoBox(a)).toHaveValue(merged, { timeout: 20_000 });
    await ctxA.close();
    await ctxB.close();
});

test('M4 widget-pack を切ると出ないが行と本文は残り、戻すと同じ位置・同じ本文で出る', async ({ page }) => {
    await seedLocalOnce(page, { text: '切る前の本文' });
    const mock = await bootWithPluginStore(page, { files: layoutFiles() });
    await waitForHubStartupForTest(page);
    await expect(memoBox(page)).toHaveValue('切る前の本文', { timeout: 20_000 });
    await expect.poll(() => remoteText(mock), { timeout: 20_000 }).toBe('切る前の本文');

    const toggle = async () => {
        await openSettingsByClick(page, 'plugins-section');
        await pluginCard(page, 'widget-pack').locator('.toggle-switch').click();
    };
    await toggle();
    await expect.poll(() => JSON.parse(mock.store.get('private/settings.json') || '{}').disabledPlugins || [], { timeout: 15_000 }).toContain('widget-pack');
    await page.reload();
    await startupDone(page);
    await escapeOutOfSettings(page); // 読み直してもプラグインのページは開いたまま (イシュー#1113)
    await expect(memoBox(page)).toHaveCount(0);
    expect(storedRows(mock).map((w) => w.id)).toEqual(['counter-total', 'pinned-memo', 'today-pick']);
    expect(await readLocal(page, MEMO_KEY)).toBe('切る前の本文');

    await toggle();
    await expect.poll(() => JSON.parse(mock.store.get('private/settings.json') || '{}').disabledPlugins || [], { timeout: 15_000 }).not.toContain('widget-pack');
    await page.reload();
    await startupDone(page);
    await escapeOutOfSettings(page); // 読み直してもプラグインのページは開いたまま (イシュー#1113)
    await expect(memoBox(page)).toHaveValue('切る前の本文', { timeout: 20_000 });
    expect(await cards(page)).toEqual([['counter-total', 'span-3'], ['pinned-memo', 'span-6'], ['today-pick', 'span-3']]);
});

test('M5 保存先が無い間はカードは出ないが端末の本文は残り、保存先を決めると出る', async ({ page }) => {
    await seedLocalOnce(page, { text: '保存先の前の本文' });
    // 保存先を決めていない端末 (bookshelf_sync なし)。並びは端末の控えに在る
    await page.addInitScript((widgets) => {
        if (sessionStorage.getItem('seeded932-ud')) return;
        sessionStorage.setItem('seeded932-ud', '1');
        localStorage.setItem('virtualBookshelf_userData', JSON.stringify({ _storage: { main: { home: { widgets } } } }));
    }, WIDGETS);
    await page.goto('index.html');
    await page.waitForFunction(() => window.bookshelf && window.bookshelf.userData);
    await expect(page.locator('#dashboard-grid .dashboard-widget').first()).toBeVisible({ timeout: 20_000 });
    await expect(memoBox(page)).toHaveCount(0);
    expect(await readLocal(page, MEMO_KEY)).toBe('保存先の前の本文');

    // 保存先 (ハブ) を決めた状態で開き直す → 出る
    const mock = await bootWithPluginStore(page, { files: layoutFiles() });
    await waitForHubStartupForTest(page);
    await expect(memoBox(page)).toHaveValue('保存先の前の本文', { timeout: 20_000 });
    await expect.poll(() => remoteText(mock), { timeout: 20_000 }).toBe('保存先の前の本文');
});
