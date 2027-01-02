// イシュー#978: ピン留めメモ (widget-pack 0.5.0) の読む表示 (Markdown) と、既定のホームに置く初めの本文 (公開ハブの /top へのリンク)。
// 保存先はハブの模擬 (tests/e2e/helpers/plugin-store.js)。リンク先は context.route で止め、本番へ通信しない。
// (1) 読む表示と長文メモのプレビューが同じ規則 (.md-body) で描かれる (値で比べる・ダークのテーマも)
// (2) 空の保存先: today-pick の直後に出て、リンクが /top へ新しいタブで開き、保存先に初めの本文が入る
// (3) 「…」の「編集」→「完了」で読む表示が変わり保存先に届く。全部消すと開き直しても入らない
// (4) 並びを持つ保存先には増えない・空で置いている保存先には入らない
// (5) widget-pack を切ると既定は前と同じ8枚。外すと並びから消え本文は残り、足し直すと同じ本文が出る
import { test, expect } from './helpers/test-base.js';
import { bootWithPluginStore, loadedPluginIds, samplePlugin } from './helpers/plugin-store.js';
import { writePinnedMemo, openPinnedMemoMenuEdit } from './helpers/pinned-memo.js';
import { waitForHubStartupForTest } from './helpers/gate-hub.js';
import { openBookMemoInAppEditor, setBookMemoValue } from './helpers/book-memo.js';

const REMOTE = 'plugins/widget-pack/data/pinned-memo.json';
const MEMO_KEY = 'bookshelf_pinnedMemo_v1';
const TOP = 'https://bookshelf.asayake.org/top';
const STARTER = `Asayake Reads で、ほかの人の記事を読めます。\n\n[ほかの人が公開した記事を見る](${TOP})`;
const DEFAULT_CORE_COUNT = 4; // js/dashboard.js の DEFAULT_LAYOUT

const memoBox = (page) => page.locator('#dashboard-grid textarea.widget-pinned-memo');
const memoWrap = (page) => page.locator('#dashboard-grid .wp-pm');
const memoView = (page) => page.locator('#dashboard-grid .wp-pm-view.md-body');
const memoToggle = (page) => page.locator('#dashboard-grid .wp-pm-toggle');
const memoWrite = (page) => page.locator('#dashboard-grid .wp-pm-write'); // 空の時の「メモを書く」の1行 (イシュー#990)
const faceValue = (page) => page.evaluate(() => document.querySelector('#md-face .CodeMirror')?.CodeMirror?.getValue() ?? null);
const remoteText = (mock) => { const t = mock.store.get(REMOTE); return t ? JSON.parse(t).text : null; };
const homeIds = (page) => page.locator('#dashboard-grid .dashboard-widget').evaluateAll((cs) => cs.map((c) => String(c.dataset.widgetId || '').split('#')[0]));
const startupDone = (page) => expect.poll(() => page.evaluate(() => Array.isArray(window.bookshelf?.pluginLoader?.standardUpdates)), { timeout: 30_000 }).toBe(true);
const layoutFiles = (widgets) => ({ 'private/main.json': JSON.stringify({ home: { widgets } }) });
async function goHome(page) {
    await waitForHubStartupForTest(page);
    await startupDone(page);
    await page.evaluate(() => { if (location.hash && location.hash !== '#') location.hash = '#'; });
    await expect(page.locator('#dashboard')).toBeVisible();
}
/** 最初に開いた時の1回だけ、端末に本文を置く (再読込では置き直さない) */
async function seedLocalOnce(page, text) {
    await page.addInitScript(([key, t]) => {
        if (sessionStorage.getItem('seeded978')) return;
        sessionStorage.setItem('seeded978', '1');
        localStorage.setItem(key, t);
    }, [MEMO_KEY, text]);
}

test.use({ viewport: { width: 1280, height: 900 } });

// ===== (1) 長文メモのプレビューと同じ見た目 =====
const MD = ['# 見出し1', '## 見出し2', '### 見出し3', '', '段落の文です。', '', '- 箇条1', '- 箇条2', '', '1. 番号1', '2. 番号2', '', '> 引用の文', '', '[リンク](https://example.com/)'].join('\n');
/** 包み (root) の字の大きさを1とした比 (em) と、そのままの値を測る */
const measure = (loc) => loc.evaluate((root) => {
    const base = parseFloat(getComputedStyle(root).fontSize);
    const em = (v) => Math.round((parseFloat(v) / base) * 1000) / 1000;
    const cs = (sel) => { const el = root.querySelector(sel); return el ? getComputedStyle(el) : null; };
    const out = { base };
    for (const h of ['h1', 'h2', 'h3']) {
        const c = cs(h);
        out[h] = { size: em(c.fontSize), weight: c.fontWeight, mt: em(c.marginTop), mb: em(c.marginBottom), px: parseFloat(c.fontSize) };
    }
    for (const l of ['ul', 'ol']) { const c = cs(l); out[l] = { type: c.listStyleType, pl: em(c.paddingLeft), plPx: parseFloat(c.paddingLeft) }; }
    out.li = cs('li').listStyleType;
    out.liDisplay = cs('li').display;
    const bq = cs('blockquote'); out.bq = parseFloat(bq.borderLeftWidth);
    const a = cs('a'); out.a = { color: a.color, deco: a.textDecorationLine };
    out.fg = getComputedStyle(root).color;
    let bgEl = root; let bg = getComputedStyle(bgEl).backgroundColor;
    while ((bg === 'rgba(0, 0, 0, 0)' || bg === 'transparent') && bgEl.parentElement) { bgEl = bgEl.parentElement; bg = getComputedStyle(bgEl).backgroundColor; }
    out.bg = bg;
    return out;
});

for (const dark of [false, true]) {
    test(`(1) 読む表示は長文メモのプレビューと同じ見た目${dark ? ' (ダークのテーマ)' : ''}: 見出し・リスト・引用・リンク`, async ({ page }) => {
        const errors = [];
        page.on('pageerror', (e) => errors.push(e.message));
        await seedLocalOnce(page, MD);
        if (dark) await page.addInitScript(() => localStorage.setItem('plugin-dark-theme:on', '1'));
        const plugins = dark ? { 'dark-theme': samplePlugin('dark-theme') } : {};
        await bootWithPluginStore(page, { plugins, files: layoutFiles([{ id: 'pinned-memo', span: 12 }]) });
        await goHome(page);
        if (dark) await expect(page.locator('body')).toHaveClass(/plugin-dark/);
        await expect(memoView(page)).toBeVisible({ timeout: 20_000 });
        await expect(memoBox(page)).toBeHidden();
        await expect(memoView(page).locator('h2')).toHaveText('見出し2');
        const card = await measure(memoView(page));

        await openBookMemoInAppEditor(page);
        await expect(page.locator('#book-memo-modal .EasyMDEContainer')).toBeVisible();
        await setBookMemoValue(page, MD);
        await page.locator('#book-memo-modal .editor-toolbar button.preview').click();
        const pv = page.locator('#book-memo-modal .editor-preview-active.md-body, #book-memo-modal .editor-preview-active-side.md-body').first();
        await expect(pv.locator('h2')).toHaveText('見出し2');
        const prev = await measure(pv);

        for (const h of ['h1', 'h2', 'h3']) {
            expect(card[h].weight, h).toBe(prev[h].weight);
            expect(card[h].size, h).toBe(prev[h].size);
            expect(card[h].mt, h).toBe(prev[h].mt);
            expect(card[h].mb, h).toBe(prev[h].mb);
            // 本文の字に対する比が同じ＝カードの字の大きさに直して差 1px 以内
            expect(Math.abs(card[h].px - (prev[h].px / prev.base) * card.base), h).toBeLessThanOrEqual(1);
        }
        for (const l of ['ul', 'ol']) {
            expect(card[l].type, l).toBe(prev[l].type);
            expect(card[l].pl, l).toBe(prev[l].pl);
            expect(card[l].plPx, l).toBeGreaterThan(0);
        }
        expect(card.li).toBe(prev.li);
        expect(card.liDisplay).toBe('list-item');
        expect(card.bq).toBe(prev.bq);
        expect(card.bq).toBeGreaterThan(0);
        expect(card.a).toEqual(prev.a);
        expect(prev.fg).not.toBe(prev.bg);
        expect(card.fg).not.toBe(card.bg);
        expect(errors).toEqual([]);
    });
}

// ===== (2)(3) 空の保存先 =====
test('(2) 空の保存先でホームを開くと、today-pick の直後にハブのトップへのリンク入りのピン留めメモが出て、新しいタブで /top が開く', async ({ page, context }) => {
    const opened = [];
    await context.route('https://bookshelf.asayake.org/**', (route) => { opened.push(route.request().url()); return route.fulfill({ status: 200, contentType: 'text/html; charset=utf-8', body: '<!doctype html><title>新着の記事</title>' }); });
    const mock = await bootWithPluginStore(page, {});
    await goHome(page);
    await expect(memoView(page)).toBeVisible({ timeout: 20_000 });
    const ids = await homeIds(page);
    expect(ids).toHaveLength(DEFAULT_CORE_COUNT + 2);
    expect(ids.slice(ids.indexOf('today-pick') + 1, ids.indexOf('today-pick') + 3)).toEqual(['year-goal', 'pinned-memo']);

    const link = memoView(page).locator('a');
    await expect(link).toHaveText('ほかの人が公開した記事を見る');
    await expect(link).toHaveAttribute('href', TOP);
    await expect(link).toHaveAttribute('target', '_blank');
    await expect(link).toHaveAttribute('rel', /noopener/);
    await expect.poll(() => remoteText(mock), { timeout: 20_000 }).toBe(STARTER);
    expect(await page.evaluate((k) => localStorage.getItem(k), MEMO_KEY)).toBe(STARTER);

    const [tab] = await Promise.all([context.waitForEvent('page'), link.click()]);
    await tab.waitForLoadState('domcontentloaded');
    expect(tab.url()).toBe(TOP);
    expect(opened).toContain(TOP);
    await tab.close();
});

test('(3) 「編集」→ 書き換え →「完了」で読む表示が変わり保存先に届く。全部消すと開き直しても初めの本文は入らない', async ({ page }) => {
    const mock = await bootWithPluginStore(page, {});
    await goHome(page);
    await expect(memoView(page)).toBeVisible({ timeout: 20_000 });
    await expect.poll(() => remoteText(mock), { timeout: 20_000 }).toBe(STARTER);

    // 読む表示の「編集」はカードの「…」の中 (0.8.0・イシュー#1000)。押すと本体の Markdown の面が開き、今の本文が入っている (イシュー#990)
    await expect(memoToggle(page)).toBeHidden();
    await openPinnedMemoMenuEdit(page, page.locator('#dashboard-grid .dashboard-widget[data-widget-id^="pinned-memo"]').first());
    await expect(page.locator('#md-face')).toHaveClass(/show/);
    expect(await faceValue(page)).toBe(STARTER);
    await page.evaluate(() => document.querySelector('#md-face .CodeMirror').CodeMirror.setValue('## 書き換えた\n- 一つ目'));
    await page.locator('#md-face-fs-done').click();
    await expect(page.locator('#md-face')).not.toHaveClass(/show/);
    await expect(memoView(page).locator('h2')).toHaveText('書き換えた');
    await expect(memoView(page).locator('li')).toHaveText('一つ目');
    await expect(memoBox(page)).toBeHidden();
    await expect.poll(() => remoteText(mock), { timeout: 20_000 }).toBe('## 書き換えた\n- 一つ目');

    // 全部消す → 「メモを書く」の1行 (空)・保存先も空
    await writePinnedMemo(page, page.locator('#dashboard-grid .dashboard-widget[data-widget-id^="pinned-memo"]').first(), '');
    await expect(memoToggle(page)).toBeHidden();
    await expect(memoWrite(page)).toBeVisible();
    await expect(memoBox(page)).toHaveValue('');
    await expect.poll(() => remoteText(mock), { timeout: 20_000 }).toBe('');

    await page.reload();
    await goHome(page);
    await expect(memoWrite(page)).toBeVisible({ timeout: 20_000 });
    await expect(memoBox(page)).toHaveValue('');
    await expect(memoView(page)).toBeHidden();
    expect(remoteText(mock)).toBe('');
});

// ===== (4) 並びを持つ保存先 =====
test('(4) 並びを持つ保存先 (pinned-memo なし) にはホームに増えない', async ({ page }) => {
    const mock = await bootWithPluginStore(page, { files: layoutFiles([{ id: 'counter-total', span: 3 }, { id: 'today-pick', span: 6 }]) });
    await goHome(page);
    await expect.poll(() => loadedPluginIds(page)).toContain('widget-pack');
    await expect(page.locator('#dashboard-grid .dashboard-widget').first()).toBeVisible();
    expect(await homeIds(page)).toEqual(['counter-total', 'today-pick']);
    await expect(memoWrap(page)).toHaveCount(0);
    expect(mock.store.has(REMOTE)).toBe(false);
});

test('(4) ピン留めメモを空で置いている保存先には初めの本文が入らず、空の欄のまま', async ({ page }) => {
    const mock = await bootWithPluginStore(page, { files: layoutFiles([{ id: 'today-pick', span: 6 }, { id: 'pinned-memo', span: 6 }]) });
    await goHome(page);
    await expect(memoWrite(page)).toBeVisible({ timeout: 20_000 });
    await expect(memoBox(page)).toHaveValue('');
    await expect(memoView(page)).toBeHidden();
    await expect(memoToggle(page)).toBeHidden();
    // 起動の突き合わせ (保存先を読む) が済むまでの間を置いてから、入っていない事を見る
    await page.waitForTimeout(2000);
    expect(mock.store.has(REMOTE)).toBe(false);
    await expect(memoBox(page)).toHaveValue('');
});

// ===== (5) 切る・外す =====
test('(5) widget-pack を切った保存先では既定のホームが本体の4枚', async ({ page }) => {
    await bootWithPluginStore(page, { files: { 'private/settings.json': JSON.stringify({ disabledPlugins: ['widget-pack'] }) } });
    await goHome(page);
    await expect(page.locator('#dashboard-grid .dashboard-widget').first()).toBeVisible();
    expect(await loadedPluginIds(page)).not.toContain('widget-pack');
    const ids = await homeIds(page);
    expect(ids).toHaveLength(DEFAULT_CORE_COUNT);
    expect(ids).not.toContain('pinned-memo');
    expect(ids).not.toContain('year-goal');
});

test('(5) ピン留めメモを外すと並びから消え本文は残り、「ウィジェット追加」で足すと同じ本文が出る', async ({ page }) => {
    const mock = await bootWithPluginStore(page, {});
    await goHome(page);
    await expect(memoView(page)).toBeVisible({ timeout: 20_000 });
    await expect.poll(() => remoteText(mock), { timeout: 20_000 }).toBe(STARTER);

    await page.locator('#dashboard-grid .dashboard-widget[data-widget-id^="pinned-memo#"] .widget-menu-btn').click();
    await expect(page.locator('#widget-op-menu')).toBeVisible();
    await page.locator('#widget-op-menu .widget-remove-btn').click();
    await expect(memoWrap(page)).toHaveCount(0);
    await expect.poll(() => page.evaluate(() => (window.bookshelf.userData._storage?.main?.home?.widgets || []).map((w) => w.id))).not.toContain('pinned-memo');
    expect(remoteText(mock)).toBe(STARTER);
    expect(await page.evaluate((k) => localStorage.getItem(k), MEMO_KEY)).toBe(STARTER);

    await page.locator('#dashboard-home-menu-btn').click();
    await page.locator('#dashboard-menu-add').click();
    await page.locator('#widget-picker-overlay .widget-picker-item[data-wid="pinned-memo"]').click();
    await expect(memoView(page)).toBeVisible({ timeout: 10_000 });
    await expect(memoView(page).locator('a')).toHaveAttribute('href', TOP);
    expect(remoteText(mock)).toBe(STARTER);
});
