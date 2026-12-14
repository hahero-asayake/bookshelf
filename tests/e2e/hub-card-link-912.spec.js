// イシュー#912: 公開ハブの記事カードで、絵 (サムネ) を押しても記事へ移る。
// 対象は2つ: ハブの /top (cf-worker/top-page.js の cardHtml) と自分のページ (js/publish-article-generator.js の indexCardHtml)。
// 決まり: 絵を題のリンクと同じ行き先の a.cover-link で包み、tabindex=-1・aria-hidden (Tab と読み上げは題のリンクだけ)。
// 本物のコードが出した HTML を偽ホストの route で返して開く (外へは出さない・絵の png も route で返す)。
// 前と変わっていない事は、同じ HTML から絵のリンクの開始・終了タグだけを抜いた版と同じ実行の中で比べる (#748 の作法)。
// 細かい形 (href・XSS・parseIndexTitles) は tests/unit/top-page.test.js と tests/unit/index-order-909.test.js。
import { test, expect } from './helpers/test-base.js';
import worker from '../../cf-worker/bookshelf-cdn.js';
import { makeSqliteD1 } from '../unit/helpers/sqlite-d1.js';

const HOST = 'https://bookshelf.asayake.org';
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=', 'base64');

// 絵のリンクの開始・終了タグだけを抜く (中の絵・面はそのまま)
const stripCoverLinks = (html) => html.replace(/<a class="cover-link"[^>]*>([\s\S]*?)<\/a>/g, '$1');

// ハブの /top: bookshelf-cdn の fetch に /top を投げた応答 (D1 は実 SQLite)。絵ありの札1枚・絵なしの札1枚
async function topHtml() {
    const DB = makeSqliteD1();
    const add = (id, pid, title, tags, at) => {
        DB._db.prepare('INSERT INTO sites (id, uid, url, title, tags, created_at, updated_at, public_id) VALUES (?,?,?,?,?,?,?,?)')
            .run(id, 'ualice', `${HOST}/alice/${pid}/`, title, tags.join(','), at, at, pid);
        for (const t of tags) DB._db.prepare('INSERT INTO site_tags (site_id, tag) VALUES (?,?)').run(id, t);
    };
    add('c1', 'p912aaaaaa', '絵ありの記事912', ['SF', '小説'], 2);
    add('c2', 'p912bbbbbb', '絵なしの記事912', [], 1);
    DB._db.prepare('UPDATE sites SET cover_url = ? WHERE id = ?').run(`${HOST}/alice/p912aaaaaa/og.png`, 'c1');
    DB._db.prepare('INSERT INTO profiles (uid, display_name, avatar_v, status, created_at, updated_at) VALUES (?,?,?,?,1,1)').run('ualice', 'アリス', '', 'active');
    const res = await worker.fetch(new Request(`${HOST}/top`), { DB }, { waitUntil() {} });
    expect(res.status).toBe(200);
    return res.text();
}

// 自分のページ: アプリを開いて PublishArticleGenerator._indexHtml の出力を得る
async function ownPageHtml(page) {
    await page.goto('index.html');
    await page.waitForFunction(() => typeof window.PublishArticleGenerator === 'function' || typeof PublishArticleGenerator === 'function');
    return page.evaluate((host) => new PublishArticleGenerator()._indexHtml('alice', [
        { publicId: 'p912cccccc', title: '自分の記事912の1', description: '説明', tags: ['SF'], ogHash: 'abc', publishedAt: 2 },
        { publicId: 'p912dddddd', title: '自分の記事912の2', publishedAt: 1 }
    ], { ctaHubTopUrl: `${host}/top` }), HOST);
}

// 偽ホストを受ける: ?v=plain は絵のリンクを抜いた版。png は小さな絵、他の道は記事の代わりの頁
async function serve(page, path, html, outside) {
    page.on('request', (r) => {
        const u = new URL(r.url());
        if (!['bookshelf.asayake.org', 'localhost'].includes(u.hostname) && !u.protocol.startsWith('data')) outside.push(r.url());
    });
    await page.route(`${HOST}/**`, (route) => {
        const u = new URL(route.request().url());
        if (u.pathname.endsWith('.png')) return route.fulfill({ status: 200, contentType: 'image/png', body: PNG });
        if (u.pathname === path) {
            return route.fulfill({ status: 200, contentType: 'text/html; charset=utf-8', body: u.searchParams.get('v') === 'plain' ? stripCoverLinks(html) : html });
        }
        return route.fulfill({ status: 200, contentType: 'text/html; charset=utf-8', body: `<!doctype html><title>記事</title><h1 id="landed">${u.pathname}</h1>` });
    });
}

// 開いた頁の測り: Tab の止まる列・role=link の数・札/絵/題の矩形・絵なしの面の字の色と下線
async function measure(page, url) {
    await page.goto(url);
    await expect(page.locator('li.card').first()).toBeVisible();
    await page.evaluate(() => Promise.all([...document.images].map((i) => i.complete ? null : new Promise((r) => { i.onload = i.onerror = r; }))));
    const links = await page.getByRole('link').count();
    const tabs = [];
    await page.evaluate(() => { document.activeElement && document.activeElement.blur(); window.scrollTo(0, 0); });
    for (let i = 0; i < 80; i++) {
        await page.keyboard.press('Tab');
        const d = await page.evaluate(() => {
            const a = document.activeElement;
            if (!a || a === document.body) return null;
            return `${a.tagName.toLowerCase()}.${a.className}|${a.getAttribute('href') || ''}|${(a.textContent || '').trim().slice(0, 20)}`;
        });
        if (!d || (tabs.length && d === tabs[0])) break;
        tabs.push(d);
    }
    await page.evaluate(() => window.scrollTo(0, 0));
    const shape = await page.evaluate(() => [...document.querySelectorAll('li.card')].map((c) => {
        const r = (el) => { if (!el) return null; const b = el.getBoundingClientRect(); return [b.x, b.y, b.width, b.height]; };
        const none = c.querySelector('.cover-none');
        const cs = none ? getComputedStyle(none) : null;
        return {
            card: r(c), cover: r(c.querySelector('.cover, .cover-none')), title: r(c.querySelector('h2 > a')),
            noneStyle: cs ? { color: cs.color, deco: cs.textDecorationLine } : null
        };
    }));
    return { links, tabs, shape };
}

function expectSameShape(a, b) {
    expect(a.length).toBe(b.length);
    a.forEach((x, i) => {
        for (const k of ['card', 'cover', 'title']) {
            expect(x[k], `${k} の札${i}`).not.toBeNull();
            x[k].forEach((v, j) => expect(Math.abs(v - b[i][k][j]), `${k} の札${i} の${j}`).toBeLessThan(0.5));
        }
        expect(x.noneStyle).toEqual(b[i].noneStyle);
    });
}

async function checkPage(page, path, html, { touch }) {
    const outside = [];
    await serve(page, path, html, outside);
    const plain = await measure(page, `${HOST}${path}?v=plain`);
    const real = await measure(page, `${HOST}${path}`);
    // 絵のリンクが在る (札の数だけ)
    expect(await page.locator('li.card > a.cover-link[tabindex="-1"][aria-hidden="true"]').count()).toBe(real.shape.length);
    // Tab の止まる列は抜いた版と同じ・.cover-link は止まらない
    expect(real.tabs.length).toBeGreaterThan(0);
    expect(real.tabs).toEqual(plain.tabs);
    expect(real.tabs.some((t) => t.includes('cover-link'))).toBe(false);
    // role=link の数も同じ (絵のリンクは読み上げに出ない)
    expect(real.links).toBe(plain.links);
    // 見た目 (矩形・絵なしの面の字) は抜いた版と同じ
    expectSameShape(real.shape, plain.shape);
    // 札ごとに絵を押すと、題のリンクと同じ行き先へ移る
    const n = real.shape.length;
    for (let i = 0; i < n; i++) {
        await page.goto(`${HOST}${path}`);
        const card = page.locator('li.card').nth(i);
        const want = await card.locator('h2 > a').evaluate((a) => a.href);
        const cover = card.locator('.cover, .cover-none');
        // /top は絵の無い記事に絵の面を出さない (#913 案J)＝押す物が無い。面が出ない事だけ見る
        if (path === '/top' && await card.locator('.cover-none').count()) { await expect(cover).toBeHidden(); continue; }
        await expect(cover).toBeVisible();
        if (touch) await cover.tap(); else await cover.click();
        await expect(page).toHaveURL(want);
        await expect(page.locator('#landed')).toHaveText(new URL(want).pathname);
    }
    expect(outside).toEqual([]);
    test.info().annotations.push({ type: 'measure912', description: JSON.stringify({ path, tabs: real.tabs.length, links: real.links, cards: n }) });
    return { plain, real };
}

for (const vp of [{ name: '1280', width: 1280, height: 800, touch: false }, { name: '390', width: 390, height: 844, touch: true }]) {
    test.describe(`札の絵を押すと記事へ移る (#912・幅${vp.name})`, () => {
        test.use({ viewport: { width: vp.width, height: vp.height }, hasTouch: vp.touch, isMobile: vp.touch });

        test('ハブの /top: 絵ありの札も絵なしの札も、絵で記事へ移る。Tab・読み上げ・見た目は前と同じ', async ({ page }) => {
            const html = await topHtml();
            const r = await checkPage(page, '/top', html, { touch: vp.touch });
            expect(r.real.shape.map((s) => !!s.noneStyle)).toEqual([false, true]);
        });

        test('自分のページ (プロフィール): 絵で記事へ移る。Tab・読み上げ・見た目は前と同じ', async ({ page }) => {
            const html = await ownPageHtml(page);
            expect(html).toContain('class="cover-link"');
            const r = await checkPage(page, '/alice/', html, { touch: vp.touch });
            expect(r.real.shape).toHaveLength(2);
        });
    });
}
