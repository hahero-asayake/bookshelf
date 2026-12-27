// README と Reads の /about が読む3枚の画面 (assets/screenshot-*.png) を、架空の見本の蔵書で手元で撮る。
// イシュー#335 で作り、#1022 で「本番と本人の記事を撮る」作りから「架空の本・手元の木・模擬のハブ」に直した
// (実在の本の題・表紙・著者を写さない＝ハヘロの決め 2026-12-28)。
//
// 使い方: node scripts/verify/shot-335-readme.mjs <出力dir> [port]
//   出力dir に screenshot-pc-home.png (1440×900)・screenshot-mobile.png (390×844)・
//   screenshot-published-article.png (812×257) を書く。名前と寸法は README と /about の img に合わせてある。
//   確かめてから assets/ へ写す。外へは出さない (保存先は route で答える模擬のハブ・表紙は自作の SVG)。
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { spawn } from 'node:child_process';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from '@playwright/test';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '../..');
const [OUT, PORT_ARG] = process.argv.slice(2);
if (!OUT) { console.error('使い方: node scripts/verify/shot-335-readme.mjs <出力dir> [port]'); process.exit(2); }
const PORT = Number(PORT_ARG || 8122);
mkdirSync(OUT, { recursive: true });

// 見本の蔵書 (題・著者は作り物。#924 の /about/writing の見本と同じ本)
const BOOKS = [
    ['星屑の観測所', '霧島 透', 200], ['月面の図書係', '霧島 透', 237], ['遠い軌道の手紙', '早瀬 ミオ', 274],
    ['砂の惑星の地図', '早瀬 ミオ', 311], ['時計塔の向こう側', '灰谷 蓮', 348], ['無重力の台所', '灰谷 蓮', 25],
    ['会議を短くする本', '青木 朔', 62], ['小さな仕組みの作り方', '青木 朔', 99], ['メモから始める仕事術', '水野 灯', 136],
    ['説明のうまい人の話し方', '水野 灯', 173], ['一日を三つに分ける', '森川 楓', 210], ['数字で話す練習', '森川 楓', 247],
    ['静かな港の喫茶店', '霧島 透', 284], ['北の灯台守', '早瀬 ミオ', 321], ['雨の日の博物館', '灰谷 蓮', 358],
    ['紙の地図を読む', '青木 朔', 35], ['午後の天文台', '水野 灯', 72], ['坂の上の古書店', '森川 楓', 109],
].map(([title, author, hue], i) => ({ asin: `BMIHON${String(i + 1).padStart(4, '0')}`, title, author, hue }));
const SHELVES = [
    { id: 'sf', name: 'SF の棚', icon: 'rocket', books: BOOKS.slice(0, 6).map((b) => b.asin) },
    { id: 'work', name: '仕事の本', icon: 'briefcase', books: BOOKS.slice(6, 12).map((b) => b.asin) },
    { id: 'walk', name: '散歩の本', icon: 'map', books: BOOKS.slice(12).map((b) => b.asin) },
];
const ARTICLE_ASIN = BOOKS[0].asin;
const HUB = 'https://mockhub.test';
const COVER_HOSTS = ['images-na.ssl-images-amazon.com', 'm.media-amazon.com', 'images-amazon.com'];

function buildData() {
    const library = JSON.parse(readFileSync(path.join(ROOT, 'tests/fixtures/fixture-library.json'), 'utf-8'));
    const userData = JSON.parse(readFileSync(path.join(ROOT, 'tests/fixtures/fixture-userdata.json'), 'utf-8'));
    const base = library.books[0];
    const all = userData.bookshelves.find((s) => s.id === 'all');
    const proto = userData.bookshelves.find((s) => s.id !== 'all');
    library.books = BOOKS.map((b, i) => ({ ...base, asin: b.asin, title: b.title, authors: b.author, productImage: `https://m.media-amazon.com/images/I/${b.asin}.jpg`, acquiredTime: 1760000000000 + i * 86400000, addedDate: 1760000000000 + i * 86400000 }));
    all.books = BOOKS.map((b) => b.asin);
    userData.bookOrder = { all: [...all.books] };
    const shelves = SHELVES.map((s, i) => ({ ...proto, id: s.id, internalId: `${s.id}x${i}`, name: s.name, iconName: s.icon, description: '', parent: all.internalId, books: [...s.books], notes: {} }));
    for (const s of shelves) userData.bookOrder[s.id] = [...s.books];
    userData.bookshelves = [all, ...shelves];
    userData.notes = {};
    userData.settings.publicDisplayName = '見本の書き手';
    return { library, userData };
}

// 自作の表紙 (無地の色に題と著者の字)
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
function coverSvg(url) {
    const asin = (url.match(/I\/([^./]+)/) || [])[1];
    const b = BOOKS.find((x) => x.asin === asin) || { title: '見本', author: '', hue: 200 };
    const h = b.hue;
    const lines = []; for (let i = 0; i < b.title.length; i += 6) lines.push(b.title.slice(i, i + 6));
    const tl = lines.slice(0, 4).map((t, i) => `<text x="150" y="${150 + i * 48}" font-size="40" text-anchor="middle" fill="hsl(${h},30%,96%)" font-family="Noto Sans CJK JP, sans-serif" font-weight="700">${esc(t)}</text>`).join('');
    return `<svg xmlns="http://www.w3.org/2000/svg" width="300" height="450" viewBox="0 0 300 450"><rect width="300" height="450" fill="hsl(${h},45%,42%)"/><rect width="16" height="450" fill="hsl(${h},45%,30%)"/><rect x="40" y="90" width="220" height="4" fill="hsl(${h},30%,85%)"/>${tl}<text x="150" y="400" font-size="22" text-anchor="middle" fill="hsl(${h},30%,88%)" font-family="Noto Sans CJK JP, sans-serif">${esc(b.author)}</text></svg>`;
}

const portOpen = (port) => new Promise((res) => { const s = net.connect(port, '127.0.0.1'); s.once('connect', () => { s.destroy(); res(true); }); s.once('error', () => res(false)); });
if (await portOpen(PORT)) { console.error(`ポート ${PORT} が使用中`); process.exit(1); }
const srv = spawn('python3', ['-m', 'http.server', String(PORT), '--bind', '127.0.0.1'], { cwd: ROOT, stdio: 'ignore' });
for (let i = 0; i < 60 && !(await portOpen(PORT)); i++) await new Promise((r) => setTimeout(r, 100));

async function newContext(browser, viewport, mobile) {
    const ctx = await browser.newContext({
        viewport, deviceScaleFactor: 1, hasTouch: mobile, isMobile: mobile, serviceWorkers: 'block', locale: 'ja-JP', timezoneId: 'Asia/Tokyo',
        ...(mobile ? { userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1' } : {}),
    });
    await ctx.route('**/*', async (route) => {
        const u = new URL(route.request().url());
        if (u.hostname === 'localhost' && u.port === String(PORT)) return route.continue();
        if (!/^https?:$/.test(u.protocol)) return route.continue();
        if (COVER_HOSTS.includes(u.hostname)) return route.fulfill({ status: 200, contentType: 'image/svg+xml', body: coverSvg(u.href) });
        if (u.hostname === 'pagead2.googlesyndication.com' || u.hostname === 'accounts.google.com') return route.fulfill({ status: 200, contentType: 'application/javascript', body: '// stub' });
        if (u.origin === HUB) {
            if (u.pathname.includes('/usage')) return route.fulfill({ json: { plan: 'free', usedBytes: 0, quotaBytes: 100 * 1048576 } });
            if (u.pathname.includes('/data/') && u.search.includes('list=1')) return route.fulfill({ json: { files: [], dirs: [] } });
            return route.fulfill({ status: 404, json: {} });
        }
        return route.fulfill({ status: 503, contentType: 'application/json', body: '{"blockedBy":"shot-335-readme"}' });
    });
    await ctx.addInitScript(() => {
        window.google = window.google || {}; window.google.accounts = window.google.accounts || {};
        window.google.accounts.id = { initialize() {}, prompt() {}, renderButton() {}, disableAutoSelect() {}, cancel() {}, revoke(_h, cb) { if (cb) cb({}); } };
        try { delete window.showDirectoryPicker; } catch (_) { /* 無ければそのまま */ }
    });
    const d = buildData();
    await ctx.addInitScript(([ud, lib, hubBase]) => {
        if (window.top !== window) return;
        try { if (sessionStorage.getItem('__shot_seeded')) return; sessionStorage.setItem('__shot_seeded', '1'); } catch (_) { return; }
        localStorage.setItem('virtualBookshelf_userData', ud);
        localStorage.setItem('virtualBookshelf_library', lib);
        localStorage.setItem('bookshelf_sync', JSON.stringify({ method: 'local', hub: { key: 'hk_test', apiBase: hubBase, email: 'sample@example.com', plan: 'free', publicBase: `${hubBase}/public/sid/`, siteId: 'sid', username: 'mihon', bookshelfBase: 'https://bookshelf.asayake.org/mihon/' }, publish: { target: 'hub' } }));
    }, [JSON.stringify(d.userData), JSON.stringify(d.library), HUB]);
    return ctx;
}

async function openApp(ctx) {
    const p = await ctx.newPage();
    const errs = []; p.on('pageerror', (e) => errs.push(String(e.message || e).slice(0, 160)));
    await p.goto(`http://localhost:${PORT}/index.html`);
    await p.waitForFunction(() => window.bookshelf && window.bookshelf.userData, null, { timeout: 30000 });
    await p.waitForFunction(() => [...document.querySelectorAll('img')].filter((i) => i.getClientRects().length && /media-amazon/.test(i.src)).length > 0, null, { timeout: 15000 }).catch(() => {});
    await p.waitForTimeout(1500);
    return { p, errs };
}

// 「保存先が未設定」の帯は見本の撮影の都合 (保存先を持たない) で出る物＝撮る直前に外す (使う人の画面では保存先を選べば出ない)
async function hideStatusBar(p) {
    await p.evaluate(() => {
        for (const r of document.querySelectorAll('.status-row')) { const par = r.parentElement; r.remove(); if (par && !par.children.length) par.style.display = 'none'; }
    });
    await p.waitForTimeout(300);
}

const rec = { made: new Date().toISOString(), notes: [] };
const browser = await chromium.launch({ headless: true, args: ['--host-resolver-rules=MAP * ~NOTFOUND , EXCLUDE localhost'] });
try {
    // ① PC のホーム
    {
        const ctx = await newContext(browser, { width: 1440, height: 900 }, false);
        const { p, errs } = await openApp(ctx);
        await hideStatusBar(p);
        await p.screenshot({ path: path.join(OUT, 'screenshot-pc-home.png') });
        rec.pcErrors = errs.slice(0, 5);
        await ctx.close();
    }
    // ② スマホのホーム
    {
        const ctx = await newContext(browser, { width: 390, height: 844 }, true);
        const { p, errs } = await openApp(ctx);
        for (const sel of ['#mobile-setup-banner-close']) {
            if (await p.locator(sel).first().isVisible().catch(() => false)) await p.locator(sel).first().tap().catch(() => {});
        }
        await hideStatusBar(p);
        await p.screenshot({ path: path.join(OUT, 'screenshot-mobile.png') });
        rec.mobileErrors = errs.slice(0, 5);
        await ctx.close();
    }
    // ③ 公開した記事の「本」ブロック：アプリの記事の生成 (PublishArticleGenerator) で記事の頁を作り、その本ブロックを撮る
    {
        const ctx = await newContext(browser, { width: 1280, height: 900 }, false);
        const { p } = await openApp(ctx);
        const html = await p.evaluate(async (asin) => {
            const g = new window.PublishArticleGenerator(window.bookshelf);
            const art = { id: 'art_mihon', publicId: 'mihon01', title: '見本の記事', tags: [], theme: { layout: 'book-c-shelf-c', color: 'aqua-white' }, blocks: [{ id: 'blk_1', type: 'book', asin, show: { shortMemo: true, rating: false, longMemo: false } }] };
            const lib = JSON.parse(localStorage.getItem('virtualBookshelf_library') || '{}');
            const state = { library: lib, allBookshelf: { books: (lib.books || []).map((b) => b.asin) }, notes: { [asin]: { memo: '観測所に住みこむ少女の一年。静かな夜の描写がいい。' } }, privateSettings: { publicDisplayName: '見本の書き手' } };
            const r = await g.build([art], { state, target: 'hub', siteBaseUrl: 'https://mockhub.test/public/sid/', siteId: 'sid', v2: true });
            const files = r && (r.files || r);
            const list = Array.isArray(files) ? files : Object.entries(files || {}).map(([path, content]) => ({ path, content }));
            const f = list.find((x) => /mihon01/.test(x.path) && /\.html$/.test(x.path)) || list.find((x) => /\.html$/.test(x.path));
            return f ? String(f.content) : null;
        }, ARTICLE_ASIN);
        if (!html) throw new Error('記事の頁を作れなかった');
        const ap = await ctx.newPage();
        await ap.route(`http://localhost:${PORT}/__article/`, (route) => route.fulfill({ status: 200, contentType: 'text/html; charset=utf-8', body: html }));
        await ap.goto(`http://localhost:${PORT}/__article/`);
        await ap.waitForTimeout(1000);
        // 名前と寸法 (812×257) は README と /about の img に合わせる＝本ブロックを 812×257 で切り抜く
        const el = ap.locator('.blk-book').first();
        const box = await el.boundingBox();
        rec.articleBox = box;
        const W = 812, H = 257;
        const x = Math.max(0, Math.round(box.x + box.width / 2 - W / 2));
        const y = Math.max(0, Math.round(box.y - 20)); // 上の「広告」の行は入れず、本ブロックの頭から
        await ap.screenshot({ path: path.join(OUT, 'screenshot-published-article.png'), clip: { x, y, width: W, height: H } });
        await ctx.close();
    }
} finally {
    await browser.close();
    srv.kill('SIGTERM');
    writeFileSync(path.join(OUT, 'shot-335-readme.json'), JSON.stringify(rec, null, 1));
    console.log(JSON.stringify(rec, null, 1));
}
