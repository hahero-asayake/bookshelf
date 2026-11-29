// イシュー#784 step6: 一覧の絵の実寸 (img の幅) を測り、タグと題の見えた大きさ (字の px × 絵の幅 ÷ 1200) を出す。
// 今 (origin/main の worktree) と後 (この作業ツリー) を同じ見本で開き、カード・SNS の絵・書く画面・公開パネルを撮る。
// 使い方: node scripts/verify/shot-784-sizes.mjs <base の root> <work の root> <出力 dir>
import { chromium, webkit, devices } from '@playwright/test';
import { spawn } from 'node:child_process';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';

const [BASE_ROOT, WORK_ROOT, OUT] = process.argv.slice(2);
mkdirSync(join(OUT, 'img'), { recursive: true });
const UD = readFileSync(join(WORK_ROOT, 'tests/fixtures/fixture-userdata.json'), 'utf-8');
const LIB = readFileSync(join(WORK_ROOT, 'tests/fixtures/fixture-library.json'), 'utf-8');
const PATH = 'private/publish/articles.json';
const T0 = Date.UTC(2026, 10, 1);
const art = (n, title, tags) => ({ id: 'a0' + n, slug: 'a0' + n, publicId: null, title, tags,
    blocks: [{ id: 'b' + n, type: 'text', markdown: '本文' }], theme: { layout: 'book-a-shelf-a', color: 'gold-white' },
    sourceShelfId: null, published: false, createdAt: T0 + n * 60000, updatedAt: T0 + n * 60000, lastBuiltAt: null });
const KINDS = [
    ['full', art(4, '上限いっぱいのタグの記事', ['あいうえおか', 'かきくけこさ', 'さしすせそた', 'たちつてとな', 'なにぬねのは'])],
    ['normal', art(3, '秋に読んだ小説のまとめ', ['小説', '秋', 'ミステリー'])],
    ['half', art(2, '半角の多いタグの記事', ['Engineering1', 'Programming2', 'JavaScripts3', 'TypeScripts4', 'Architecture'])],
    ['over', art(1, '上限を超えた今までの記事', ['一', '二', '三', '四', '五', '六', 'あいうえおかきくけこさ'])],
];
const ARTS = KINDS.map(k => k[1]);

function serve(root, port) {
    const p = spawn('python3', ['-m', 'http.server', String(port), '--bind', '127.0.0.1'], { cwd: root, stdio: 'ignore' });
    return p;
}
const wait = (ms) => new Promise(r => setTimeout(r, ms));

async function boot(page, url) {
    await page.addInitScript(([u, l]) => {
        localStorage.setItem('virtualBookshelf_userData', u);
        localStorage.setItem('virtualBookshelf_library', l);
        localStorage.setItem('bookshelf_sync', JSON.stringify({ method: 'local' }));
    }, [UD, LIB]);
    await page.goto(url + '/index.html');
    await page.waitForFunction(() => !!(window.bookshelf && window.bookshelf.userData), null, { timeout: 30000 });
    await page.evaluate(([arts, path]) => {
        window.bookshelf.saveUserData = async () => {};
        if (window.HubAuth) window.HubAuth.renderSignInButton = () => {};
        const mem = new Map([[path, { articles: arts }]]);
        const ad = window.bookshelf.storage.adapter;
        ad.readJSON = async (p) => (mem.has(p) ? JSON.parse(JSON.stringify(mem.get(p))) : null);
        ad.writeJSON = async (p, d) => { mem.set(p, JSON.parse(JSON.stringify(d))); };
        window.bookshelf._isSyncReady = () => true;
    }, [ARTS, PATH]);
    await page.evaluate(() => window.bookshelf.openPublishPagesModal());
    await page.waitForSelector('#art-list-view', { state: 'visible' });
}
async function cardsReady(page) {
    for (const [, a] of KINDS) {
        const card = page.locator(`#art-list .pp-card[data-id="${a.id}"]`).first();
        await card.scrollIntoViewIfNeeded();
        for (let i = 0; i < 60; i++) {
            const ok = await card.evaluate(el => { const im = el.querySelector('.pp-card-art img'); return !!(im && im.complete && im.naturalWidth > 0); });
            if (ok) break;
            await wait(200);
        }
    }
}
const measure = (page) => page.evaluate((ids) => ids.map(id => {
    const im = document.querySelector(`#art-list .pp-card[data-id="${id}"] .pp-card-art img`);
    const r = im ? im.getBoundingClientRect() : null;
    return { id, w: r ? Math.round(r.width * 10) / 10 : null, x: r ? Math.round(r.left) : null };
}), ARTS.map(a => a.id));
const planOf = (page) => page.evaluate((ids) => ids.map(id => {
    const a = window.bookshelf.publishArticleStore.get(id);
    const g = window.PublishArticleGenerator.ogpArgs(a, (window.bookshelf.userData || {}).settings || {});
    const p = window.PublishOgpImage.layout(g.article, g.theme, g.opts);
    return { id, version: p.version, tagPx: p.tagPx || 24, tags: p.tags, titleLines: p.title };
}), ARTS.map(a => a.id));
async function snsPng(page, side, kind, id) {
    const b64 = await page.evaluate(async (i) => {
        const a = window.bookshelf.publishArticleStore.get(i);
        const g = window.PublishArticleGenerator.ogpArgs(a, (window.bookshelf.userData || {}).settings || {});
        const r = await window.PublishOgpImage.render(g.article, g.theme, g.opts);
        let s = ''; const u = r.bytes; for (let k = 0; k < u.length; k++) s += String.fromCharCode(u[k]); return btoa(s);
    }, id);
    writeFileSync(join(OUT, 'img', `sns-${kind}-${side}.png`), Buffer.from(b64, 'base64'));
}

const out = { measure: {}, plan: {} };
const sides = [['now', BASE_ROOT, 8187], ['new', WORK_ROOT, 8188]];
const procs = sides.map(([, root, port]) => serve(root, port));
await wait(1500);
const { defaultBrowserType: _b, ...iphone } = devices['iPhone 13'];
try {
    for (const [side, , port] of sides) {
        const url = `http://127.0.0.1:${port}`;
        for (const [eng, bt, ctxOpt] of [['chromium-390', chromium, iphone], ['webkit-390', webkit, iphone], ['chromium-1280', chromium, { viewport: { width: 1280, height: 800 } }]]) {
            const br = await bt.launch();
            const ctx = await br.newContext(ctxOpt);
            const page = await ctx.newPage();
            await boot(page, url);
            await cardsReady(page);
            out.measure[`${side}/${eng}`] = await measure(page);
            if (eng === 'chromium-390') {
                out.plan[side] = await planOf(page);
                for (const [kind, a] of KINDS) {
                    const card = page.locator(`#art-list .pp-card[data-id="${a.id}"]`).first();
                    await card.scrollIntoViewIfNeeded();
                    await card.screenshot({ path: join(OUT, 'img', `card-${kind}-${side}.png`) });
                    await snsPng(page, side, kind, a.id);
                }
                // 書く画面・公開パネル (上限いっぱいの記事)
                await page.evaluate(() => window.scrollTo(0, 0));
                await page.locator(`#art-list .pp-card[data-id="a03"] .pp-card-art`).first().click();
                await page.waitForSelector('#art-edit-view', { state: 'visible' });
                const ed = page.locator('#art-mode-edit');
                if (await ed.isVisible()) await ed.click();
                await wait(600);
                if (side === 'new') {
                    await page.screenshot({ path: join(OUT, 'img', 'edit-row-new.png') });
                    await page.click('#art-tag-row'); await wait(700);
                    await page.screenshot({ path: join(OUT, 'img', 'tag-sheet-new.png') });
                    await page.keyboard.press('Escape'); await wait(500);
                }
                const hb = page.locator('#art-publish-header');
                if (await hb.isVisible()) await hb.click(); else await page.click('#art-bar-publish');
                await page.waitForSelector('#art-publish-modal', { state: 'visible' }); await wait(700);
                await page.screenshot({ path: join(OUT, 'img', `pub-${side}.png`) });
                if (side === 'new') {
                    // まとめて付ける (一覧→選ぶ→3本→［タグ］)
                    await page.keyboard.press('Escape'); await wait(400);
                    await page.goBack(); await page.waitForSelector('#art-list-view', { state: 'visible' }); await wait(400);
                    await page.click('#art-list-select');
                    for (const id of ['a01', 'a02', 'a03']) await page.locator(`#art-list .pp-card[data-id="${id}"] .pp-card-art`).first().click();
                    await page.evaluate(() => window.scrollTo(0, 0)); await wait(300);
                    await page.screenshot({ path: join(OUT, 'img', 'bulk-bar-new.png') });
                    await page.click('#art-bulk-tag'); await wait(700);
                    await page.locator('.art-tag-item[data-tag-label="小説"]').click().catch(() => {});
                    await wait(300);
                    await page.screenshot({ path: join(OUT, 'img', 'bulk-sheet-new.png') });
                }
            }
            await br.close();
        }
    }
} finally { procs.forEach(p => p.kill()); }
writeFileSync(join(OUT, 'sizes.json'), JSON.stringify(out, null, 2));
console.log(JSON.stringify(out.measure));
