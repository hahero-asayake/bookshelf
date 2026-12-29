// イシュー#1067: Asayake Reads に置く記事の絵 (og.png) を、公開パネルの「pushする」から送った物の画素で見る。
// 見る事: 地の色はどの配色の記事でも同じ・右下にロゴ (イシュー#1072)・左下は地の色だけ・左の帯と区切り線と右下のサイト名は無い。
// 座標と形そのものは単体 (tests/unit/ogp-logo-1067.test.js) が見る。ここは実ブラウザの Canvas で塗れた事を見る。
import { test, expect } from './helpers/test-base.js';
import { mockSyncReady, stubScheduleSync } from './helpers/sync.js';
import { waitForAppLoaded } from './helpers/app-misc.js';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { enterArtEdit } from './helpers/art-editor.js';

const here = dirname(fileURLToPath(import.meta.url));
const UD = readFileSync(join(here, '../fixtures/fixture-userdata.json'), 'utf-8');
const LIB = readFileSync(join(here, '../fixtures/fixture-library.json'), 'utf-8');
const HUB = 'https://mockhub.test';
const BG = '#f6f5f1', GREEN = '#0b5c47';

// 送り先＝ハブの模擬。保存先はメモリに差し替え、記事を1本だけ置く
async function boot(page, color) {
    const sent = { files: null };
    await page.route(`${HUB}/**`, async (route) => {
        const { pathname } = new URL(route.request().url());
        if (pathname === '/publish' && route.request().method() === 'POST') {
            sent.files = route.request().postDataJSON().files;
            return route.fulfill({ json: { ok: true, siteUrl: `${HUB}/public/sid/` } });
        }
        if (pathname === '/usage') return route.fulfill({ json: { plan: 'free', usedBytes: 0, quotaBytes: 100 * 1048576 } });
        if (pathname === '/publish/articles') return route.fulfill({ json: { autoPublish: false, gate: { ok: true }, articles: [] } });
        return route.fulfill({ status: 404, json: {} });
    });
    await page.addInitScript(([userData, library, hub]) => {
        localStorage.setItem('virtualBookshelf_userData', userData);
        localStorage.setItem('virtualBookshelf_library', library);
        localStorage.setItem('bookshelf_sync', JSON.stringify({
            method: 'local',
            hub: { key: 'hk_test', apiBase: hub, email: 'test@example.com', plan: 'free', publicBase: `${hub}/public/sid/`, siteId: 'sid', username: 'hahero', bookshelfBase: 'https://bookshelf.asayake.org/hahero/' },
            publish: { target: 'hub' },
        }));
    }, [UD, LIB, HUB]);
    await page.goto('index.html');
    await waitForAppLoaded(page);
    await page.evaluate(([library, notes, color]) => {
        const at = Date.UTC(2026, 11, 1);
        const mem = new Map([
            ['private/library.json', library],
            ['private/bookshelves.json', { bookshelves: [{ internalId: 'fixall001', slug: 'all', name: 'すべて', isSpecial: true }] }],
            ['private/bookshelves/all.json', { books: library.books.map((b) => b.asin) }],
            ['private/notes.json', { notes }],
            ['private/publish/articles.json', { articles: [{
                id: 'a01', slug: 'a01', publicId: null, title: '朝の台所で読んだ三冊', tags: ['朝の読書', '料理の本'],
                blocks: [{ id: 'b1', type: 'text', markdown: '本文' }, { id: 'b2', type: 'book', asin: library.books[0].asin, show: { memo: false } }],
                theme: { layout: 'book-a-shelf-a', color }, sourceShelfId: null, published: false, createdAt: at, updatedAt: at, lastBuiltAt: null,
            }] }],
        ]);
        const { adapter } = window.bookshelf.storage;
        adapter.readJSON = async (path) => (mem.has(path) ? structuredClone(mem.get(path)) : null);
        adapter.writeJSON = async (path, data) => { mem.set(path, structuredClone(data)); };
        window.bookshelf.flushSync = async () => {};
        window.HubAuth.renderSignInButton = () => {};
    }, [JSON.parse(LIB), JSON.parse(UD).notes, color]);
    await mockSyncReady(page, true);
    await stubScheduleSync(page);
    return sent;
}

// 絵を実ブラウザで開き、範囲 [x0, y0, x1, y1) ごとに 色→画素数 を数える
const countColors = (page, base64, zones) => page.evaluate(async ([b64, zones]) => {
    const bmp = await createImageBitmap(await (await fetch(`data:image/png;base64,${b64}`)).blob());
    const ctx = new OffscreenCanvas(bmp.width, bmp.height).getContext('2d');
    ctx.drawImage(bmp, 0, 0);
    const out = { size: [bmp.width, bmp.height] };
    for (const [name, [x0, y0, x1, y1]] of Object.entries(zones)) {
        const { data } = ctx.getImageData(x0, y0, x1 - x0, y1 - y0);
        const n = {};
        for (let i = 0; i < data.length; i += 4) {
            const hex = '#' + [data[i], data[i + 1], data[i + 2]].map((v) => v.toString(16).padStart(2, '0')).join('');
            n[hex] = (n[hex] || 0) + 1;
        }
        out[name] = n;
    }
    return out;
}, [base64, zones]);

const isSunrise = (hex) => {
    const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
    return r >= 0xe0 && r <= 0xef && g >= 0x60 && g <= 0x84 && b >= 0x2c && b <= 0x39;
};
const sum = (counts, want) => Object.entries(counts).reduce((n, [hex, c]) => n + (want(hex) ? c : 0), 0);

for (const [label, color] of [['明るい', 'gold-white'], ['濃い', 'aqua-dark']]) {
    test(`${label}配色の記事を push すると、絵は同じ地の色で右下にロゴが在り、左下は地の色だけで、左の帯・線・右下の字は無い`, async ({ page }) => {
        const sent = await boot(page, color);
        await page.evaluate(() => window.bookshelf.openPublishPagesModal());
        await page.locator('#art-list .pp-card[data-id="a01"] .pp-card-art').click();
        await expect(page.locator('#art-edit-view')).toBeVisible();
        await enterArtEdit(page);
        expect(await page.evaluate(() => window.bookshelf.publishArticleStore.get('a01').theme.color)).toBe(color);
        await page.click('#art-publish-header');
        await page.click('#art-pub-go');
        await page.click('.cfm-ok'); // 初めての push の同意
        await expect.poll(() => sent.files).not.toBeNull();
        const og = sent.files.find((f) => f.path.endsWith('/og.png'));
        expect(og, `送った物: ${sent.files.map((f) => f.path)}`).toBeTruthy();

        const px = await countColors(page, og.content, {
            top: [0, 0, 1200, 60],
            band: [0, 0, 24, 630],         // 左の帯が在った所
            left: [0, 440, 872, 630],      // ロゴの左＝前にロゴが在った左下と、区切り線 (y=500) が在った所
            right: [1120, 440, 1200, 630], // 題とタグの右端より右＝墨がはみ出さない
            logo: [878, 452, 1120, 600],
            edge: [1112, 454, 1120, 598],  // ロゴの右端＝朝日が右端まで届く
            sun: [1035, 460, 1047, 472],   // 朝日の上の方 (字の無い所)
            eye: [918, 528, 923, 533],     // R の中の目の真ん中
        });
        expect(px.size).toEqual([1200, 630]);
        expect(Object.keys(px.top)).toEqual([BG]);
        expect(Object.keys(px.band)).toEqual([BG]);
        expect(Object.keys(px.left)).toEqual([BG]);
        expect(Object.keys(px.right)).toEqual([BG]);
        expect(sum(px.edge, isSunrise)).toBeGreaterThan(100);
        expect(Object.keys(px.eye)).toEqual([GREEN]);
        expect(Object.keys(px.sun).filter((hex) => !isSunrise(hex))).toEqual([]);
        expect(sum(px.logo, isSunrise)).toBeGreaterThan(5000);
        expect(sum(px.logo, (hex) => hex === GREEN)).toBeGreaterThan(3000);
        expect(sum(px.logo, (hex) => hex === '#ffffff')).toBeGreaterThan(200); // Asayake の白い字
    });
}
