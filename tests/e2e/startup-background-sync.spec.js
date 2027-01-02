// 起動の2段化 (C-277) の回帰テスト
//  ローカルデータがある端末では、クラウド同期 (ハブ) の完了を待たずに
//  ローディングが消えて操作可能になり、確認中は細い帯だけが出る。
import { test, expect } from './helpers/test-base.js';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const here = dirname(fileURLToPath(import.meta.url));
const fixtureUserData = readFileSync(join(here, '../fixtures/fixture-userdata.json'), 'utf-8');
const fixtureLibrary = readFileSync(join(here, '../fixtures/fixture-library.json'), 'utf-8');

test('ローカルデータあり: ハブ同期が終わる前に loading が消え、「確認しています」帯が出る', async ({ page }) => {
    await page.addInitScript(([userData, library]) => {
        // 端末のデータと保存先は最初の1回だけ入れる (読み直しのたびに入れ直すと、「キャンセル」で戻した保存先を
        // 上書きする・イシュー#1150)。下の fetch の保留は、読み直した後にも掛かる
        const first = !sessionStorage.getItem('startupBgSeeded');
        sessionStorage.setItem('startupBgSeeded', '1');
        if (first) localStorage.setItem('virtualBookshelf_userData', userData);
        if (first) localStorage.setItem('virtualBookshelf_library', library);
        if (first) localStorage.setItem('bookshelf_sync', JSON.stringify({
            method: 'hub',
            hub: { apiBase: 'https://hub.example/api', key: 'hk_test', uid: 'u1', email: 'x@example.com' }
        }));
        // ハブ API への fetch を保留にして「同期が終わらない」状況を作る。
        // __resolveHubFetches() を呼ぶと溜まったリクエストへ 404 (=ファイル無し) を返す。
        window.__hubPending = [];
        const origFetch = window.fetch.bind(window);
        window.fetch = (input, init) => {
            const url = typeof input === 'string' ? input : (input && input.url) || '';
            if (url.includes('hub.example')) {
                return new Promise((resolve) => {
                    window.__hubPending.push(() => resolve(new Response('', { status: 404 })));
                });
            }
            return origFetch(input, init);
        };
        window.__resolveHubFetches = () => { window.__hubPending.splice(0).forEach((fn) => fn()); };
    }, [fixtureUserData, fixtureLibrary]);
    await page.goto('index.html');
    await page.waitForFunction(() => window.bookshelf && window.bookshelf.userData);

    // 同期リクエストは保留中のまま…
    await expect.poll(() => page.evaluate(() => window.__hubPending.length)).toBeGreaterThan(0);
    // …でもローディングは消えて本棚が出ている (同期完了を待たない)
    await expect(page.locator('#loading')).toBeHidden();
    await expect(page.locator('#view-main')).toBeVisible();
    // 全画面スピナーの代わりに、細い帯で「最新のデータを確認中」
    await expect(page.locator('#app-status-bar .status-checking')).toBeVisible();

    // 同期を出し切ると帯は消える (404 → ハブ空 → confirmDialog が出る → キャンセル → 保存先を未設定に戻して
    // 読み直す・イシュー#1150)。読み直した後はハブから読まないので、ハブへの通信が保留のままでも起動が終わる。
    await page.evaluate(() => { window.__hubAuto = setInterval(() => window.__resolveHubFetches(), 50); });
    // ハブ空判定の confirmDialog (初期化しますか？) は「キャンセル」相当で流す
    // (旧 confirm() は page.on('dialog') 未設定時の Playwright 既定で自動キャンセルされていた経路と同じにする)
    const cfmOverlay = page.locator('.cfm-overlay');
    await cfmOverlay.waitFor({ state: 'visible' });
    const reloaded = page.waitForEvent('load');
    await cfmOverlay.locator('.cfm-cancel').click();
    await reloaded;
    await expect(page.locator('#loading')).toBeHidden();
    await expect(page.locator('#view-main')).toBeVisible();
    await expect(page.locator('#app-status-bar .status-checking')).toBeHidden({ timeout: 10000 });
    await expect(cfmOverlay).toHaveCount(0);
});

test('ローカルデータなし (初回起動・同期未設定): 従来どおり loading 後に welcome が出る', async ({ page }) => {
    await page.goto('index.html');
    await page.waitForFunction(() => window.bookshelf && window.bookshelf.userData);
    await expect(page.locator('#loading')).toBeHidden();
    // 蔵書ゼロ → welcome オンボーディング (ADR-053)
    await expect(page.locator('#view-main')).toBeVisible();
});
