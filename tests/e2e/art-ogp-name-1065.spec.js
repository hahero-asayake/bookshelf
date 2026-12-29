// イシュー#1065: 自前の GitHub に置く記事の共有画像に出す名前。「送り先の設定」の欄 (GitHub の時だけ) と、
// 「仕上げとpush」の［共有画像］(push した時の og.png と同じ絵)・一覧の絵が、同じ名前で替わる事を見る。
import { test, expect } from './helpers/test-base.js';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { mockSyncReady } from './helpers/sync.js';

const here = dirname(fileURLToPath(import.meta.url));
const UD = readFileSync(join(here, '../fixtures/fixture-userdata.json'), 'utf-8');
const LIB = readFileSync(join(here, '../fixtures/fixture-library.json'), 'utf-8');
const BASE = Date.UTC(2026, 10, 1, 0, 0, 0);
const ART = {
    id: 'g1', slug: 'g1', publicId: 'pubg1xxxxx', title: '星屑の観測所を読んで', tags: ['読書'],
    blocks: [{ id: 'b1', type: 'text', markdown: '本文' }], theme: { layout: 'book-a-shelf-a', color: 'gold-white' }, sourceShelfId: null,
    published: true, createdAt: BASE, updatedAt: BASE + 60000, lastBuiltAt: BASE + 60001,
};

async function boot(page, target, settings = { publicDisplayName: '見本' }) {
    const sync = { method: 'local', hub: { username: 'u1065' }, github: { token: 'dummy-for-test' }, publish: { target, repo: target === 'github' ? 'o/r' : '' } };
    await page.addInitScript(([u, l, sy, st]) => {
        const ud = JSON.parse(u); ud.settings = { ...(ud.settings || {}), ...st };
        localStorage.setItem('virtualBookshelf_userData', JSON.stringify(ud));
        localStorage.setItem('virtualBookshelf_library', l);
        localStorage.setItem('bookshelf_sync', JSON.stringify(sy));
    }, [UD, LIB, sync, settings]);
    await page.goto('index.html');
    await expect.poll(() => page.evaluate(() => !!(window.bookshelf && window.bookshelf.userData))).toBe(true);
    await page.evaluate((a) => {
        window.__saves = [];
        window.bookshelf.saveUserData = async () => { window.__saves.push(window.bookshelf.userData.settings.ogpSiteName); };
        if (window.HubAuth) window.HubAuth.renderSignInButton = () => {};
        const mem = new Map([['private/publish/articles.json', { articles: [a] }]]);
        const ad = window.bookshelf.storage.adapter;
        ad.readJSON = async (p) => (mem.has(p) ? JSON.parse(JSON.stringify(mem.get(p))) : null);
        ad.writeJSON = async (p, d) => { mem.set(p, JSON.parse(JSON.stringify(d))); };
    }, ART);
    await mockSyncReady(page, true);
    await page.evaluate(() => window.bookshelf.openPublishPagesModal());
    await expect(page.locator('#art-list .pp-card[data-id="g1"]')).toBeVisible();
}
const openFace = async (page) => {
    await page.locator('#art-list .pp-card[data-id="g1"] .pp-card-art').click();
    await page.locator('#art-publish-header').click();
    await expect(page.locator('#art-publish-modal')).toBeVisible();
};
const img = (page) => page.locator('#art-fin-ogp-img');
const field = (page) => page.locator('#setting-ogp-site-name');
// 名前から決まる絵の鍵 (null＝Asayake Reads のロゴ)
const hashFor = (page, name) => page.evaluate(([a, n]) => {
    const P = window.PublishOgpImage;
    return P.hash(P.layout(a, a.theme, n === null ? { logo: 'reads' } : { siteName: n }));
}, [ART, name]);
const expectShare = async (page, name) => {
    await expect(img(page)).toHaveAttribute('data-hash', await hashFor(page, name));
    await expect(img(page)).toHaveAttribute('alt', `共有画像（右下は「${name === null ? 'Asayake Reads' : name}」）`);
    await expect(img(page)).toBeVisible();
    await expect.poll(() => img(page).evaluate((el) => (el.complete ? [el.naturalWidth, el.naturalHeight] : null))).toEqual([1200, 630]);
};

for (const vp of [{ name: 'PC 1280', width: 1280, height: 800 }, { name: 'スマホ 390', width: 390, height: 844 }]) {
    test.describe(`共有画像に出す名前 (イシュー#1065・${vp.name})`, () => {
        test.use({ viewport: { width: vp.width, height: vp.height } });

        test('GitHub: 欄に名前を入れると、面の共有画像も一覧の絵もその名前になる。空に戻すと「〇〇 の本棚」', async ({ page }) => {
            await boot(page, 'github');
            await openFace(page);
            await expect(img(page)).toBeHidden();
            await page.locator('#art-fin-w-ogp').click();
            await expect(page.locator('#art-fin-w-ogp')).toHaveAttribute('aria-pressed', 'true');
            await expect(page.locator('#art-fin-frame')).toBeHidden();
            await expectShare(page, '見本 の本棚');
            // 絵は横にはみ出さず、4行と［pushする］は画面の中に残る
            const r = await page.evaluate(() => ({
                over: document.getElementById('art-fin-pv-box').scrollWidth - document.getElementById('art-fin-pv-box').clientWidth,
                go: document.getElementById('art-pub-go').getBoundingClientRect().bottom, h: window.innerHeight,
            }));
            expect(r.over).toBeLessThanOrEqual(0);
            expect(r.go).toBeLessThanOrEqual(r.h);

            await page.locator('#art-pub-target-change').click();
            await expect(field(page)).toBeVisible();
            await expect(field(page)).toHaveAttribute('placeholder', '見本 の本棚');
            await field(page).fill('  月の 図書室 ');
            await field(page).press('Tab');
            await expect(field(page)).toHaveValue('月の 図書室');
            expect(await page.evaluate(() => window.__saves.at(-1))).toBe('月の 図書室');
            await page.locator('#art-target-sheet-done').click();
            await expectShare(page, '月の 図書室');

            await page.locator('#art-pub-target-change').click();
            await expect(field(page)).toHaveValue('月の 図書室');
            await field(page).fill('');
            await page.locator('#art-target-sheet-done').click();
            await expectShare(page, '見本 の本棚');
        });

        test('送り先を替えると、欄の有無と共有画像が替わる (Asayake Reads はロゴのまま)', async ({ page }) => {
            await boot(page, 'hub', { publicDisplayName: '見本', ogpSiteName: '月の図書室' });
            await openFace(page);
            await page.locator('#art-fin-w-ogp').click();
            await expectShare(page, null);
            await page.locator('#art-pub-target-change').click();
            await expect(page.locator('#art-target-sheet')).toBeVisible();
            await expect(field(page)).toBeHidden();
            await page.locator('#publish-target-select').selectOption('github');
            await expect(field(page)).toBeVisible();
            await expect(field(page)).toHaveValue('月の図書室');
            await expectShare(page, '月の図書室');
            await page.locator('#publish-target-select').selectOption('hub');
            await expect(field(page)).toBeHidden();
            await expectShare(page, null);
        });

        test('一覧で名前を替えると、一覧の絵がその場で替わる', async ({ page }) => {
            await boot(page, 'github');
            const card = page.locator('#art-list .pp-card[data-id="g1"] .pp-card-img');
            await expect(card).toBeVisible();
            const before = await card.getAttribute('src');
            await page.locator('#art-dest-open').click();
            await field(page).fill('月の図書室');
            await field(page).press('Tab');
            await expect.poll(() => card.getAttribute('src')).not.toBe(before);
            await expect(card).toBeVisible();
            // 端末の控え (push の og.png と同じ物) も新しい名前の絵になっている
            await expect.poll(() => page.evaluate(async () => ((await window.PublishOgpCache.shared().get('g1')) || {}).hash)).toBe(await hashFor(page, '月の図書室'));
            await expect(page.locator('#art-target-sheet')).toBeVisible();
        });

        test('共有画像を見た後に見た目を開くと記事の姿に戻り、面を開き直した時も記事の姿から始まる', async ({ page }) => {
            await boot(page, 'github');
            await openFace(page);
            await page.locator('#art-fin-w-ogp').click();
            await expectShare(page, '見本 の本棚');
            await page.locator('#art-look-btn').click();
            await expect(page.locator('#art-fin-frame')).toBeVisible();
            await expect(img(page)).toBeHidden();
            await page.locator('#art-look-sheet .art-look-sheet-close').click();
            await page.locator('#art-fin-w-ogp').click();
            await expect(img(page)).toBeVisible();
            await page.locator('#art-pub-close').click();
            await page.locator('#art-publish-header').click();
            await expect(page.locator('#art-fin-w-sp')).toHaveAttribute('aria-pressed', 'true');
            await expect(page.locator('#art-fin-frame')).toBeVisible();
        });
    });
}
