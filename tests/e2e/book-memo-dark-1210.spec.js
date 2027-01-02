// イシュー#1210: 読書ノートを書く欄の字の比。暗い配色では、書く欄の上と選んだ範囲の上の両方で4.5以上。
// 明るい配色の色は変えない (下の LIGHT は、直す前の画面から取った値)。
import { test, expect } from './helpers/test-base.js';
import { bootAppForTest } from './helpers/gate-setup.js';
import { createHubStateForTest, seedHubDataForTest, seedHubLoginForTest, mockHubForTest, waitForHubStartupForTest } from './helpers/gate-hub.js';

const AS = 'B000000001';
const MD = '## はじめに\n\n本文の見本です。**太字**と*斜め*と~~消した字~~と`コード`。\n\n- 箇条書き\n\n1. 番号付き\n\n> 引用の文\n\n[リンク](https://example.com "題")\n\nhttps://example.com/a\n\n<b class="x">印</b>\n\n---\n\n```\nまとまったコード\n```\n';
const LIGHT = {
    'cm-attribute': '121,93,163',
    'cm-comment': '28,31,36',
    'cm-em': '28,31,36',
    'cm-header cm-header-2': '28,31,36',
    'cm-hr': '28,31,36',
    'cm-link': '127,140,141',
    'cm-quote cm-quote-1': '127,140,141',
    'cm-strikethrough': '28,31,36',
    'cm-string': '24,54,145',
    'cm-string cm-url': '170,178,179',
    'cm-strong': '28,31,36',
    'cm-tag': '99,163,92',
    'cm-tag cm-bracket': '99,163,92',
    'cm-variable-2': '28,31,36',
    '本文': '28,31,36',
};

async function openMemo(page, dark) {
    const hub = createHubStateForTest();
    seedHubDataForTest(hub, { exportDate: '2026-11-01T00:00:00.000Z' });
    const put = (p, c) => { hub.seq += 1; hub.files.set(p, { content: c, etag: `"v${hub.seq}"` }); };
    const notes = JSON.parse(hub.files.get('private/notes.json').content);
    notes.notes[AS] = { memo: '', rating: 0, ...(notes.notes[AS] || {}), hasDetailMemo: true };
    put('private/notes.json', JSON.stringify(notes));
    put(`private/books/${AS}__フィクスチャの本_1.md`, MD);
    await seedHubLoginForTest(page, hub, { method: 'hub', library: false });
    await mockHubForTest(page, hub);
    await bootAppForTest(page);
    await waitForHubStartupForTest(page);
    if (dark) await page.evaluate(async () => {
        const mod = await import(new URL('plugins-sample/dark-theme/index.js', document.baseURI).href);
        mod.activate(window.bookshelf.pluginAPI.forPlugin('dark-theme'), { id: 'dark-theme' });
        document.body.classList.add('plugin-dark');
    });
    await page.evaluate((x) => { location.hash = `#book/${x}`; }, AS);
    await page.locator(`.memo-file-btn[data-asin="${AS}"]:visible`).first().click();
    await expect(page.locator('#book-memo-modal .CodeMirror')).toBeVisible();
    await expect(page.locator('#book-memo-modal .CodeMirror')).toContainText('まとまったコード');
}
// 字の種類 (class) ごとの、地との比の一番小さい値と字の色。on=選んだ範囲の色を地に足して比べる
const measure = (page, on) => page.evaluate((on) => {
    const c2 = Object.assign(document.createElement('canvas'), { width: 1, height: 1 }).getContext('2d', { willReadFrequently: true });
    const px = (layers) => { c2.clearRect(0, 0, 1, 1); for (const l of layers) { c2.fillStyle = l; c2.fillRect(0, 0, 1, 1); } return [...c2.getImageData(0, 0, 1, 1).data].slice(0, 3); };
    const lum = (p) => { const f = p.map((v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }); return 0.2126 * f[0] + 0.7152 * f[1] + 0.0722 * f[2]; };
    const ratio = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((m, n) => n - m); return Math.round((x + 0.05) / (y + 0.05) * 100) / 100; };
    // 選んだ範囲の地: パソコンは部品が敷く要素、スマホ (iPhone 相当) はブラウザの選択 (::selection)。css はどちらにも同じ色を当てる
    const sel = (e) => { const s = document.querySelector('#book-memo-modal .CodeMirror-selected'); return s ? getComputedStyle(s).backgroundColor : getComputedStyle(e, '::selection').backgroundColor; };
    const bgs = (e) => { const l = []; for (; e; e = e.parentElement) l.unshift(getComputedStyle(e).backgroundColor); return ['#fff', ...l]; };
    const el = document.querySelector('#book-memo-modal .CodeMirror'); const out = {}; const tw = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    while (tw.nextNode()) {
        const e = tw.currentNode.parentElement;
        if (!tw.currentNode.data.trim() || tw.currentNode.data === '\u200b' || !e.getClientRects().length || e.closest('.CodeMirror-measure')) continue;
        const cs = getComputedStyle(e);
        const base = on ? [...bgs(el), sel(e), ...(e.classList.contains('cm-comment') ? [cs.backgroundColor] : [])] : bgs(e);
        const fg = px([...base, cs.color]); const r = ratio(fg, px(base));
        const k = (/cm-/.test(e.className) && e.className.replace(/cm-formatting\S*\s?/g, '').trim()) || '本文';
        if (!out[k] || out[k][0] > r) out[k] = [r, fg.join()];
    }
    return out;
}, on);
const low = (m) => Object.entries(m).filter(([, v]) => v[0] < 4.5).map(([k, v]) => `${k} ${v[0]}`);

for (const vp of [{ width: 390, height: 844 }, { width: 1280, height: 800 }]) {
    test.describe(`読書ノートを書く欄の字の色 (イシュー#1210・${vp.width})`, () => {
        test.use({ viewport: vp, hasTouch: vp.width < 600 });
        test('暗い配色: 書く欄の上の字の比が4.5以上', async ({ page }) => {
            await openMemo(page, true);
            expect(low(await measure(page, false))).toEqual([]);
        });
        test('暗い配色: 選んだ範囲の上の字の比が4.5以上', async ({ page }) => {
            await openMemo(page, true);
            await page.locator('#book-memo-modal .CodeMirror').evaluate((el) => { el.CodeMirror.focus(); el.CodeMirror.execCommand('selectAll'); });
            // 選んだ範囲の地が、ふだんの地と違う色で敷かれている事 (敷かれていないと、下の比べは選んでいない時と同じ値になる)
            await expect.poll(() => page.evaluate(() => {
                const s = document.querySelector('#book-memo-modal .CodeMirror-selected'), line = document.querySelector('#book-memo-modal .CodeMirror-line > span');
                const c = s ? getComputedStyle(s).backgroundColor : getComputedStyle(line, '::selection').backgroundColor;
                const p = document.createElement('i'); p.style.backgroundColor = 'color-mix(in srgb, var(--accent) 30%, var(--panel))'; document.querySelector('#book-memo-modal').append(p); const want = getComputedStyle(p).backgroundColor; p.remove();
                return c === want;
            })).toBe(true);
            expect(low(await measure(page, true))).toEqual([]);
        });
        test('明るい配色: 字の色は前と同じ', async ({ page }) => {
            await openMemo(page, false);
            expect(Object.fromEntries(Object.entries(await measure(page, false)).map(([k, v]) => [k, v[1]]))).toEqual(LIGHT);
        });
    });
}
