// イシュー#942 (ADR-227): 5,000冊で自動の本棚 (標準 smart-shelves の「お気に入り」★5) が固まらない事を見る。
// #830 の型 (widget-pack-830.spec.js の 5,000冊) に倣い、起動の読込から通す (保存先＝ハブの模擬)。
// CI で揺れないよう、確かめるのは回数だけ＝1回の出し直しで match を呼ぶ回数が蔵書の数を超えない。
// 時間 (起動して左ナビに出るまで・開く・★を1冊変える・「すべての本」を開く) と長いタスクは annotation に記録するだけ。
// 記録の書き出し先は環境変数 SMART_PERF_OUT (指定した時だけ JSON を書く)。
import { test, expect } from './helpers/test-base.js';
import { writeFileSync } from 'node:fs';
import { bootWithPluginStore, loadedPluginIds } from './helpers/plugin-store.js';
import { waitForHubStartupForTest } from './helpers/gate-hub.js';

const OUT = process.env.SMART_PERF_OUT || '';
const N = 5000;

const mkBooks = (n) => Array.from({ length: n }, (_, i) => ({
    asin: `B0SP${String(i).padStart(6, '0')}`, title: `見本の本 ${i + 1}`, authors: '見本の著者',
    acquiredTime: 1700000000000 + (n - i) * 1000, readStatus: 'UNKNOWN', productImage: '', source: 'fixture', addedDate: 1700000000000
}));

/** 先頭から k 冊に★5 (ratedAt はばらす) */
const mkNotes = (books, k) => ({ notes: Object.fromEntries(books.slice(0, k).map((b, i) => [b.asin, { rating: 5, ratedAt: new Date(Date.UTC(2026, 0, 1) + i * 60000).toISOString() }])) });

/** 行を押して、題が変わり一覧が描かれた次の描画までの時間 (ms) と、その間の長いタスク */
const openRow = (page, id, title) => page.evaluate(async ({ id, title }) => {
    const row = document.querySelector(`#sidebar-bookshelf-tree .tree-node[data-bookshelf-id="${CSS.escape(id)}"]`);
    const r0 = row.getBoundingClientRect();
    const target = document.elementFromPoint(r0.left + r0.width / 2, r0.top + r0.height / 2) || row;
    window.__lt = [];
    const t = performance.now();
    target.click();
    const deadline = t + 20000;
    while (document.querySelector('#current-bookshelf-title')?.textContent !== title && performance.now() < deadline) {
        await new Promise((r) => setTimeout(r, 0));
    }
    await new Promise((r) => requestAnimationFrame(() => setTimeout(r, 0)));
    return { ms: performance.now() - t, longTasks: window.__lt.filter((d) => d > 50).length };
}, { id, title });

/** ★を1冊変えて (本の一覧の星と同じ口 rateFromUi)、次の描画まで */
const rateOne = (page, asin, rating) => page.evaluate(async ({ asin, rating }) => {
    window.__lt = [];
    window.__mc = 0;
    const t = performance.now();
    await window.bookshelf.rateFromUi(asin, rating);
    await new Promise((r) => requestAnimationFrame(() => setTimeout(r, 0)));
    await new Promise((r) => setTimeout(r, 300));
    return { ms: performance.now() - t, longTasks: window.__lt.filter((d) => d > 50).length, matchCalls: window.__mc };
}, { asin, rating });

const median = (a) => { const s = [...a].sort((x, y) => x - y); return s[Math.floor(s.length / 2)]; };

for (const k of [0, 50, N]) {
    test(`5,000冊・★5 が ${k} 冊: 出し直し1回の match は蔵書の数以下・時間は記録 (#942)`, async ({ page }, info) => {
        test.setTimeout(180_000);
        await page.setViewportSize({ width: 1280, height: 900 });
        const books = mkBooks(N);
        await page.addInitScript(() => {
            window.__lt = [];
            try { new PerformanceObserver((l) => { for (const e of l.getEntries()) window.__lt.push(e.duration); }).observe({ type: 'longtask', buffered: true }); } catch { /* longtask の無い版は記録だけ欠ける */ }
        });
        const t0 = Date.now();
        // 起動から左ナビに出るまでの時間を測るので、起動の終わりは待たせない (測った後で待つ・イシュー#1061)
        await bootWithPluginStore(page, { waitStartup: false, books, files: { 'private/notes.json': JSON.stringify(mkNotes(books, k)) } });
        await expect.poll(() => loadedPluginIds(page), { timeout: 60_000 }).toContain('smart-shelves');
        const row = page.locator('#sidebar-bookshelf-tree .tree-node[data-smart="1"]');
        await expect(row).toBeVisible({ timeout: 60_000 });
        const bootMs = Date.now() - t0;
        await waitForHubStartupForTest(page);
        await expect(row.locator('.bsr-count')).toHaveText(new RegExp(`^${k.toLocaleString('ja-JP')}$|^${k}$`));

        // match を数える (登録簿の entry を数える写しに差し替える。並び・判定は元の match のまま)
        await page.evaluate(() => {
            const ss = window.bookshelfAPI.smartShelves;
            const i = ss._list.findIndex((e) => e.key === '~favorites');
            const e = ss._list[i];
            window.__mc = 0;
            ss._list[i] = Object.freeze({ ...e, match: (b, n) => { window.__mc++; return e.match(b, n); } });
            ss.invalidate();
        });
        const allId = await page.locator('#sidebar-bookshelf-tree .tree-node').first().getAttribute('data-bookshelf-id');
        const allTitle = await page.evaluate((id) => (window.bookshelf.userData.bookshelves.find((b) => b.id === id) || {}).name, allId);

        // 「すべての本」と交互に3回ずつ開く (同じ実行の相手と比べる)
        const all = [], smart = [], smartMatch = [];
        for (let r = 0; r < 3; r++) {
            all.push(await openRow(page, allId, allTitle));
            await page.evaluate(() => { window.__mc = 0; window.bookshelfAPI.smartShelves.invalidate(); });
            smart.push(await openRow(page, '~favorites', 'お気に入り'));
            smartMatch.push(await page.evaluate(() => window.__mc));
        }
        await expect(page).toHaveURL(/#\/bookshelf\/~favorites$/);
        // 内訳: 中身の出し直し (控えを捨てて asinsOf) と、一覧の描き直し (applyFilters) を別々に
        const parts = await page.evaluate(() => {
            const ss = window.bookshelfAPI.smartShelves; const out = { asinsOf: [], applyFilters: [] };
            for (let i = 0; i < 3; i++) {
                ss.invalidate(); let t = performance.now(); ss.asinsOf('~favorites'); out.asinsOf.push(Math.round(performance.now() - t));
                t = performance.now(); window.bookshelf.applyFilters(); out.applyFilters.push(Math.round(performance.now() - t));
            }
            return out;
        });
        // 開いたまま★を1冊変える (5→4 か 0→5)。相手は「すべての本」で同じ★を変えた時
        const asin = books[0].asin;
        const onSmart = await rateOne(page, asin, k > 0 ? 4 : 5);
        await rateOne(page, asin, k > 0 ? 5 : 0);
        await openRow(page, allId, allTitle);
        const onAll = await rateOne(page, asin, k > 0 ? 4 : 5);
        await rateOne(page, asin, k > 0 ? 5 : 0);
        // 今の「評価で絞り込み中に★を変える」(★5 で絞った「すべての本」・一覧から外れて描き直す) とも比べる
        await page.evaluate(() => { window.bookshelf.ratingFilter = new Set([5]); window.bookshelf.applyFilters(); });
        await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => setTimeout(r, 300))));
        const onAllRated = await rateOne(page, asin, k > 0 ? 4 : 5);
        await rateOne(page, asin, k > 0 ? 5 : 0);
        await page.evaluate(() => { window.bookshelf.ratingFilter = new Set(); window.bookshelf.applyFilters(); });

        // 回数: 1回の出し直し (開く・★を変える) で match を呼ぶのは蔵書の数まで
        for (const c of smartMatch) expect(c).toBeLessThanOrEqual(N);
        expect(onSmart.matchCalls).toBeLessThanOrEqual(N);

        const rec = {
            k, bootMs,
            allMs: all.map((x) => Math.round(x.ms)), smartMs: smart.map((x) => Math.round(x.ms)),
            ratio: +(median(smart.map((x) => x.ms)) / median(all.map((x) => x.ms))).toFixed(2),
            openLongTasks: { all: all.map((x) => x.longTasks), smart: smart.map((x) => x.longTasks) },
            smartMatch, parts,
            rateOnSmart: { ms: Math.round(onSmart.ms), longTasks: onSmart.longTasks, matchCalls: onSmart.matchCalls },
            rateOnAll: { ms: Math.round(onAll.ms), longTasks: onAll.longTasks, matchCalls: onAll.matchCalls },
            rateOnAllRated5: { ms: Math.round(onAllRated.ms), longTasks: onAllRated.longTasks },
        };
        info.annotations.push({ type: 'timing', description: JSON.stringify(rec) });
        console.log(`[942 perf] ${JSON.stringify(rec)}`);
        if (OUT) writeFileSync(`${OUT}/smart-perf-${k}.json`, JSON.stringify(rec, null, 2));
    });
}
