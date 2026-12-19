// イシュー#812 step4: 起動の種 (ensureStandardPlugins) の書き込みで1件だけ失敗しても、残りの標準は保存先に入り、同じ起動で読み込まれる。
// 起動の読込から通す: 保存先＝ハブの模擬 (tests/e2e/helpers/plugin-store.js・#809) に標準を1つも置かずに起動し、
// 標準の1個 (dark-theme) の index.js の HEAD (送る前の版の確認＝入り口 H1) だけ 500 にする。
//   GET まで 500 にすると #809 の unreadableIds (読めない id は書き戻さない) の道に入る＝ここは HEAD だけ。
// 直す前 (syncBatch 1回) は5個15件が全部入らず0個になった (#809 F16 の事象)。案B (storage.syncGroups) で4個が入る。
import { test, expect } from './helpers/test-base.js';
import { bootWithPluginStore, loadedPluginIds, isPluginBodyPath } from './helpers/plugin-store.js';
import { SORTED_STANDARD_IDS as STANDARD_IDS } from './helpers/standard-plugins.js';

const FAIL_ID = 'dark-theme';
const FAIL_PATH = `plugins/${FAIL_ID}/index.js`;
const SEED_FILES = ['manifest.json', 'index.js', '.seed'];

test.describe('起動の種: 1件の書き込みが落ちても、残りの標準は入る (イシュー#812)', () => {
    test(`${FAIL_PATH} の HEAD だけ 500 → 残り4個が保存先に入って読み込まれ、${FAIL_ID} は無い。失敗を外して再読込すると ${FAIL_ID} も入る`, async ({ page }) => {
        const state = { fail: true };
        const warns = [];
        page.on('console', (m) => { if (m.type() === 'warning' && m.text().includes('標準機能シードの書き込みに失敗')) warns.push(m.text()); });
        const { store, writes } = await bootWithPluginStore(page, {
            failGet: (p, method) => state.fail && method === 'HEAD' && p === FAIL_PATH
        });
        const others = STANDARD_IDS.filter((id) => id !== FAIL_ID);

        // 落ちた id 以外の標準が同じ起動で読み込まれる
        await expect.poll(() => loadedPluginIds(page), { timeout: 30_000 }).toEqual(others);
        // 保存先: 残り4個の3件ずつは在り、落ちた id の3件は無い (書き込みの記録にも無い)
        for (const id of others) for (const f of SEED_FILES) expect(store.has(`plugins/${id}/${f}`), `${id}/${f}`).toBe(true);
        for (const f of SEED_FILES) expect(store.has(`plugins/${FAIL_ID}/${f}`), `${FAIL_ID}/${f}`).toBe(false);
        expect(writes.filter((w) => w.path.startsWith(`plugins/${FAIL_ID}/`))).toEqual([]);
        // 見せ方は console.warn だけ (今と同じ・②の決定)。落ちた id が出る
        await expect.poll(() => warns.some((w) => w.includes(FAIL_ID)), { timeout: 10_000 }).toBe(true);

        // 失敗を外して再読込 → 次の起動の種が落ちた id だけを補い、5個とも読み込まれる
        state.fail = false;
        const before = writes.length;
        await page.reload();
        await expect.poll(() => loadedPluginIds(page), { timeout: 30_000 }).toEqual(STANDARD_IDS);
        for (const f of SEED_FILES) expect(store.has(`plugins/${FAIL_ID}/${f}`), `${FAIL_ID}/${f}`).toBe(true);
        // 補ったのは落ちた id の3件だけ (在る4個には触らない＝非破壊)
        // 種が書く本体 (manifest.json・index.js・.seed) だけを数える。plugins/<id>/data/ は標準機能が自分で書くデータ (ピン留めメモの初めの本文等) で種の物ではない (イシュー#997)
        expect(writes.slice(before).map((w) => w.path).filter(isPluginBodyPath).sort())
            .toEqual(SEED_FILES.map((f) => `plugins/${FAIL_ID}/${f}`).sort());
    });
});
