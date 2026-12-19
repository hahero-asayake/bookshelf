// イシュー#683: GitHub を保存先にすると、標準機能 (js/plugin-loader.js の STANDARD_PLUGIN_IDS) が1回目の起動でリポジトリに書き込まれ
// (シード)、同じ起動で有効になる。再読込の後も同じ数のままで、シードを書き直さない。
// 前は E2E の GitHub の模擬 (helpers/gate-github.js) がフォルダの一覧を返さず、GitHub の E2E ではプラグインが常に0個で、
// 起動のたびにシードを書き直していた (683-results.md §1)。プラグインの数の読み方は plugin-seed.spec.js と同じ (bookshelf._* ではない)。
import { test, expect } from './helpers/test-base.js';
import { bootAppForTest } from './helpers/gate-setup.js';
import { waitForHubStartupForTest } from './helpers/gate-hub.js';
import { createMockGitHubForTest, seedGitHubDataForTest, seedGitHubLoginForTest, mockGitHubForTest, readGitHubFileForTest } from './helpers/gate-github.js';
import { SORTED_STANDARD_IDS as STANDARD_IDS } from './helpers/standard-plugins.js';


const loadedPluginIds = (page) => page.evaluate(() => {
    const l = window.bookshelf && window.bookshelf.pluginLoader;
    return l ? [...l.loaded.keys()].sort() : [];
});
// リポジトリの main にある plugins/<id>/ の id
const repoPluginIds = (gh) => [...new Set([...gh.trees.get(gh.commits.get(gh.head).tree).keys()]
    .filter((p) => p.startsWith('plugins/')).map((p) => p.split('/')[1]))].sort();
// main の履歴のうち、plugins/ の下 (プラグインのソース) を書いた commit の数 (シードの書き込みの回数)。
// plugins/<id>/data/ はプラグインが書く利用者のデータ (ピン留めメモの本文等) でシードではない＝数えない (イシュー#990)
function seedCommitCount(gh) {
    let n = 0;
    for (let sha = gh.head; sha;) {
        const c = gh.commits.get(sha);
        const parent = c.parents[0] ? gh.commits.get(c.parents[0]) : null;
        if (parent) {
            const now = gh.trees.get(c.tree);
            const before = gh.trees.get(parent.tree);
            if ([...now.keys()].some((p) => p.startsWith('plugins/') && !/^plugins\/[^/]+\/data\//.test(p) && now.get(p) !== before.get(p))) n += 1;
        }
        sha = c.parents[0] || null;
    }
    return n;
}
// from 番目から後に届いた、まとめ保存の書き込み (blobs・trees の POST) の数
const batchWrites = (gh, from) => gh.requests.slice(from).filter((r) => r.method === 'POST' && /\/git\/(blobs|trees)$/.test(r.path)).length;

test('GitHub: 1回目の起動で標準機能がリポジトリに書き込まれて有効になり、再読込の後も同じ数のまま、書き直さない', async ({ page }) => {
    const gh = createMockGitHubForTest();
    seedGitHubDataForTest(gh);
    await seedGitHubLoginForTest(page, gh);
    await mockGitHubForTest(page, gh);

    // 1回目の起動: シードが1回入り、同じ起動で標準機能が有効になる
    await bootAppForTest(page);
    await waitForHubStartupForTest(page);
    await expect.poll(() => loadedPluginIds(page), { timeout: 20_000 }).toEqual(STANDARD_IDS);
    expect(repoPluginIds(gh), 'リポジトリに標準機能がある').toEqual(STANDARD_IDS);
    expect(seedCommitCount(gh), '1回目の起動のシードの書き込み').toBe(1);
    const failed = await page.evaluate(() => [...window.bookshelf.pluginLoader.failedToLoad.entries()]);
    expect(failed, '標準機能の読み込みの失敗が無い').toEqual([]);

    // 1回目の起動では、ホームの既定の並びのピン留めメモが初めの本文を1回だけ書く (イシュー#978・意図した書き込み)。
    // その書き込みが届いてから再読込する (イシュー#990: 0.6.0 でもこの書き込みは標準機能の読込の約0.2秒後に届く＝前は数える時機の運で0回に見えていた)
    await expect.poll(() => readGitHubFileForTest(gh, 'plugins/widget-pack/data/pinned-memo.json'), { timeout: 20_000 }).not.toBeNull();
    // 再読込: 一覧から標準機能が読めるので、シードを書かずに標準機能が有効になる
    const sentBefore = gh.requests.length;
    await page.reload();
    await page.waitForFunction(() => window.bookshelf && window.bookshelf.userData);
    await waitForHubStartupForTest(page);
    // ensureStandardPlugins の後に loadEnabledPlugins が流れる (js/bookshelf.js _runStartupTail) ので、標準機能が有効になった時には書くかどうかが決まっている
    await expect.poll(() => loadedPluginIds(page), { timeout: 20_000 }).toEqual(STANDARD_IDS);
    expect(batchWrites(gh, sentBefore), '再読込の後のまとめ保存の書き込み (blobs・trees の POST)').toBe(0);
    expect(seedCommitCount(gh), 'シードの書き込みは1回目の起動の1回だけ').toBe(1);
    expect(repoPluginIds(gh)).toEqual(STANDARD_IDS);
    // もう1回再読込しても、まとめ保存の書き込みは0回 (ピン留めメモは保存先と同じ本文＝書かない)
    const sent2 = gh.requests.length;
    await page.reload();
    await page.waitForFunction(() => window.bookshelf && window.bookshelf.userData);
    await waitForHubStartupForTest(page);
    await expect.poll(() => loadedPluginIds(page), { timeout: 20_000 }).toEqual(STANDARD_IDS);
    await page.waitForTimeout(2000);
    expect(batchWrites(gh, sent2), '2回目の再読込の後のまとめ保存の書き込み').toBe(0);
});
