// イシュー#1137: 記事の一覧は、公開の状態と閲覧数を出さず、push したのに公開待ちの記事だけを知らせる。
// ハブの模擬 (gate-hub.js) の pushGate (足りない物)・articleStates (管理画面の「非公開にする」)・failArticleStates (読めない) で
// 公開の状態を決め、札・一覧の上の1行・絞り込み・「記事の URL をコピー」・push の後の箱を見る。
import { test, expect } from './helpers/test-base.js';
import { bootAppForTest } from './helpers/gate-setup.js';
import { enterArtEdit } from './helpers/art-editor.js';
import { artListFilterTexts, pickArtListOption } from './helpers/art-list.js';
import { createHubStateForTest, seedHubDataForTest, seedHubLoginForTest, mockHubForTest, waitForHubStartupForTest, HUB_BASE, READS_ADMIN_URL } from './helpers/gate-hub.js';

const BASE = Date.UTC(2026, 10, 1, 0, 0, 0);
const SETTINGS_URL = READS_ADMIN_URL.replace('tab=posts', 'tab=settings');
const mk = (id, extra = {}) => ({
    id, slug: id, publicId: null, title: '記事' + id, tags: [], blocks: [{ id: 'b' + id, type: 'text', markdown: '本文' }],
    theme: { layout: 'book-a-shelf-a', color: 'gold-white' }, sourceShelfId: null,
    published: false, createdAt: BASE, updatedAt: BASE + 1000, lastBuiltAt: null, ...extra
});
const pushed = (id, extra = {}) => mk(id, { published: true, publicId: 'Pub1137' + id, lastBuiltAt: BASE + 2000, ...extra });
const changed = (id, extra = {}) => pushed(id, { updatedAt: BASE + 9000, ...extra });
const TWO = { mergeNote: { role: 'kept', pair: 'x1', at: BASE } };
// 未push 3 (うち1つは題も文章も無い・1つは2台で変更)・push後に変更あり 2 (うち1つは2台で変更)・push済 2
const ARTICLES = () => [
    mk('n1'), mk('n2', { title: '無題の記事', blocks: [] }), mk('n3', TWO),
    changed('c1'), changed('c2', TWO), pushed('p1'), pushed('p2')
];
const ALL_PRIVATE = Object.fromEntries(['c1', 'c2', 'p1', 'p2'].map((id) => ['Pub1137' + id, 'private']));
const STATES = {
    公開中: {},
    公開待ち: { hub: { pushGate: ['name'] }, waiting: ['c1', 'c2', 'p1', 'p2'] },
    非公開: { hub: { articleStates: ALL_PRIVATE } },
    読めない: { hub: { pushGate: ['name'], failArticleStates: true } },
    GitHub: { hub: { pushGate: ['name'] }, target: 'github' }
};

async function boot(page, { hub: opts = {}, target = 'hub', articles = ARTICLES(), width = 390, open = true } = {}) {
    await page.setViewportSize({ width, height: 844 });
    const hub = createHubStateForTest();
    seedHubDataForTest(hub);
    Object.assign(hub, opts);
    hub.files.set('private/publish/articles.json', { content: JSON.stringify({ articles }), etag: '"art1137"' });
    hub.pushedIds = new Set(articles.filter((a) => a.publicId).map((a) => a.publicId));
    // コピーした字を控える (webkit はクリップボードを読む許可を渡せない)
    await page.addInitScript(() => {
        window.copied1137 = [];
        Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async (t) => { window.copied1137.push(t); } } });
    });
    await seedHubLoginForTest(page, hub, { method: 'hub', library: false, target });
    await mockHubForTest(page, hub);
    await bootAppForTest(page);
    await waitForHubStartupForTest(page);
    if (open) await openList(page, articles.length);
    return hub;
}
async function openList(page, n) {
    await page.evaluate(() => window.bookshelf.openPublishPagesModal());
    await expect(page.locator('#publish-pages-modal')).toHaveClass(/show/);
    await expect(page.locator('#art-list .pp-card')).toHaveCount(n);
}
async function closeList(page) {
    await page.evaluate(() => window.bookshelf.closePublishPagesModal());
    await expect(page.locator('#publish-pages-modal')).toBeHidden();
}
// 道は全体で比べる (保存ファイルの道 /data/private/publish/articles.json にも同じ字が入る)
const reads = (hub) => hub.requests.filter((r) => r.method === 'GET' && r.path === '/publish/articles').length;
const statReads = (hub) => hub.requests.filter((r) => /stats/.test(r.path)).length;
const card = (page, id) => page.locator(`#art-list .pp-card[data-id="${id}"]`);
const wait = (page) => page.locator('#art-list .pp-status-wait:visible');
const waitingIds = (page) => page.locator('#art-list .pp-card').evaluateAll((els) => els
    .filter((el) => [...el.querySelectorAll('.pp-status-wait')].some((s) => s.getClientRects().length)).map((el) => el.dataset.id).sort());
const note = (page) => page.locator('#art-wait-note');
const noteText = (n) => `公開待ちの記事が${n}件あります。Asayake Reads での名前を入力すると公開されます。 管理画面を開く`;
// 公開の状態を読んだ回数が n 回の所で落ち着くまで待つ。後から通信を1つ往復させる＝アプリがそれより前に始めた読み取りは、数に入り、画面にも映っている
async function settled(page, hub, n) {
    await expect.poll(() => reads(hub)).toBeGreaterThanOrEqual(n);
    await page.evaluate(async (url) => {
        await fetch(url);
        await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
    }, `${HUB_BASE}/usage`);
    expect(reads(hub)).toBe(n);
}

test.describe('記事の一覧の公開待ちの知らせ (イシュー#1137)', () => {
    for (const [name, { hub: opts, target = 'hub', waiting = [] }] of Object.entries(STATES)) {
        test(`① ${name}: 札・一覧の上の1行・絞り込み。数は出さず、数を読む通信は0回`, async ({ page }) => {
            const hub = await boot(page, { hub: opts, target });
            await settled(page, hub, target === 'hub' ? 1 : 0);
            // 札: push の状態は5通りのどれでも同じ。公開待ちは公開待ちの時だけ
            for (const [id, text] of [['n1', '未push'], ['n2', '未push'], ['n3', '未push'], ['c1', 'push後に変更あり'], ['c2', 'push後に変更あり'], ['p1', 'push済'], ['p2', 'push済']]) {
                await expect(card(page, id).locator('.pp-card-status .pp-status').first()).toHaveText(text);
            }
            expect(await page.locator('#art-list .pp-card', { has: page.locator('.pp-status-ver') }).evaluateAll((els) => els.map((el) => el.dataset.id).sort())).toEqual(['c2', 'n3']);
            await expect.poll(() => waitingIds(page)).toEqual(waiting);
            if (waiting.length) {
                await expect(wait(page).first()).toHaveText('公開待ち');
                await expect(wait(page).first().locator('svg')).toBeVisible();
                await expect(note(page)).toBeVisible();
                await expect(note(page)).toHaveText(noteText(waiting.length));
                await expect(note(page).locator('a')).toHaveAttribute('href', SETTINGS_URL);
                await expect(note(page).locator('button')).toHaveCount(0); // 閉じるボタンは無い
            } else await expect(note(page)).toBeHidden();
            // 一覧の画面に見えている字 (読み上げだけの字・絵の中は除く)
            const shown = await page.locator('#art-list-view').innerText();
            expect(shown).not.toMatch(/公開中|非公開|閲覧|ブックマーク|スキ|7,?531|8,?642/);
            if (!waiting.length) expect(shown).not.toContain('公開待ち');
            await expect(page.locator('#art-list .pp-views')).toHaveCount(0);
            // 絞り込み: 項目は4つだけ。後ろの3つの合計は「すべて」と同じ
            await page.locator('#art-list-sort-btn').click();
            const items = page.locator('#art-list-sheet .art-ls-item[data-filter]');
            await expect(items).toHaveCount(4);
            await expect(page.locator('#art-list-sheet .art-ls-item[data-filter]:visible')).toHaveCount(4);
            expect(await artListFilterTexts(page)).toEqual(['すべて（7）', '未push（3）', 'push後に変更あり（2）', 'push済（2）']);
            await expect(items.locator('.art-ls-desc')).toHaveText(['まだ送っていない記事', '送った後に書き直した記事', '今の内容を送ってある記事']);
            expect(await page.locator('#art-list-sheet').innerText()).not.toMatch(/公開待ち|公開中|非公開|未編集|2台で変更|中身が空|別の版/);
            expect(reads(hub)).toBe(target === 'hub' ? 1 : 0);
            expect(statReads(hub)).toBe(0);
        });
    }

    test('② 絞り込みの3つに、どの記事も1回だけ入る (公開待ち・2台で変更・題も文章も無い記事が混ざった一覧)。0件の項目も出る', async ({ page }) => {
        await boot(page, { hub: { pushGate: ['name'] } });
        await expect(note(page)).toBeVisible();
        const seen = [];
        for (const [f, want] of [['unpushed', ['n1', 'n2', 'n3']], ['changed', ['c1', 'c2']], ['pushed', ['p1', 'p2']]]) {
            await pickArtListOption(page, 'filter', f);
            await expect(page.locator('#art-list .pp-card')).toHaveCount(want.length);
            const ids = await page.locator('#art-list .pp-card').evaluateAll((els) => els.map((el) => el.dataset.id).sort());
            expect(ids).toEqual(want);
            seen.push(...ids);
            await expect(note(page)).toHaveText(noteText(4)); // 1行は絞っても一覧の全部の数
        }
        expect(seen.sort()).toEqual(ARTICLES().map((a) => a.id).sort());
        // 検索で絞ると0件の項目ができる
        await pickArtListOption(page, 'filter', 'all');
        await page.fill('#art-list-search', '記事n1');
        await expect.poll(() => artListFilterTexts(page)).toEqual(['すべて（1）', '未push（1）', 'push後に変更あり（0）', 'push済（0）']);
        await page.locator('#art-list-sort-btn').click();
        await expect(page.locator('#art-list-sheet .art-ls-item[data-filter]:visible')).toHaveCount(4);
    });

    test('③ 公開待ちを読むのは一覧を開くたびに1回。描き直しでは読まない。名前を入れて開き直すと、札と1行が消える', async ({ page }) => {
        const hub = await boot(page, { hub: { pushGate: ['name'] } });
        await expect(note(page)).toHaveText(noteText(4));
        await expect(wait(page)).toHaveCount(4);
        await page.fill('#art-list-search', '記事p');
        await expect(page.locator('#art-list .pp-card')).toHaveCount(2);
        await expect(wait(page)).toHaveCount(2); // 描き直した札にも出る
        await page.fill('#art-list-search', '');
        await expect(page.locator('#art-list .pp-card')).toHaveCount(7);
        await settled(page, hub, 1);
        await closeList(page);
        await openList(page, 7);
        await settled(page, hub, 2);
        await expect(note(page)).toBeVisible();
        hub.pushGate = []; // 管理画面で名前を入力した
        await closeList(page);
        await openList(page, 7);
        await expect(note(page)).toBeHidden();
        await expect(wait(page)).toHaveCount(0);
        await settled(page, hub, 3);
        // 記事を開いて「←」で戻るのも、一覧を開いた1回
        await card(page, 'p1').locator('.pp-card-art').click();
        await expect(page.locator('#art-edit-view')).toBeVisible();
        await page.locator('#art-back').click();
        await expect(page.locator('#art-list .pp-card')).toHaveCount(7);
        await settled(page, hub, 4);
    });

    test('④ 一部だけ公開待ち: 非公開の記事と、運営が止めた記事は数えない。足りない物が2つなら両方を書く', async ({ page }) => {
        const hub = await boot(page, { hub: { pushGate: ['username', 'name'], articleStates: { Pub1137p1: 'private' }, moderatedIds: ['Pub1137p2'] } });
        await expect(note(page)).toHaveText('公開待ちの記事が2件あります。Asayake Reads でのユーザー名と名前を入力すると公開されます。 管理画面を開く');
        expect(await waitingIds(page)).toEqual(['c1', 'c2']);
        await settled(page, hub, 1);
    });

    test('⑤ push した記事が1件も無い一覧では、公開の状態を読まない', async ({ page }) => {
        const hub = await boot(page, { hub: { pushGate: ['name'] }, articles: [mk('n1'), mk('n2')] });
        await settled(page, hub, 0);
        await expect(note(page)).toBeHidden();
        expect(statReads(hub)).toBe(0);
    });

    test('⑥ 管理画面から戻った時: 公開待ちが在る間だけ読み直す。続けて戻っても1回・無くなった後は読まない', async ({ page }) => {
        const hub = await boot(page, { hub: { pushGate: ['name'] } });
        await expect(note(page)).toBeVisible();
        await settled(page, hub, 1);
        const back = (n) => page.evaluate((n) => { for (let i = 0; i < n; i++) document.dispatchEvent(new Event('visibilitychange')); }, n);
        await back(3);
        await settled(page, hub, 2);
        await expect(note(page)).toBeVisible();
        hub.pushGate = [];
        await back(1);
        await expect(note(page)).toBeHidden();
        await expect(wait(page)).toHaveCount(0);
        await settled(page, hub, 3);
        await back(3);
        await settled(page, hub, 3);
    });

    const URL_OF = (id) => `https://bookshelf.asayake.org/hahero/Pub1137${id}/`;
    const copied = (page) => page.evaluate(() => window.copied1137);
    for (const { name, say } of [
        { name: '公開待ち', say: '公開待ちのため、記事の URL はまだ開けません。' },
        { name: '非公開', say: '非公開のため、記事の URL は開けません。' },
        { name: '読めない' }, { name: '公開中' }
    ]) {
        test(`⑦ 「記事の URL をコピー」: ${name} → ${say ? '理由を知らせ、URL を渡さない。公開中に変わった後はコピーする' : 'そのままコピーする'} (一覧の ⋯ と、一覧を通らずに開いた記事の ⋯)`, async ({ page }) => {
            const hub = await boot(page, { hub: STATES[name].hub, open: false });
            const toastOf = (text) => page.locator('.toast', { hasText: text });
            // 一覧を通らずに開いた記事
            await page.evaluate(() => { location.hash = '#/publish/p1'; });
            await expect(page.locator('#art-edit-view')).toBeVisible();
            await page.locator('#art-more-btn').click();
            await page.locator('#art-copy-url').click();
            await expect(toastOf(say || '記事の URL をコピーしました。')).toBeVisible();
            expect(await copied(page)).toEqual(say ? [] : [URL_OF('p1')]);
            await page.evaluate(() => { window.copied1137.length = 0; document.querySelectorAll('.toast').forEach((t) => t.remove()); });
            // 一覧の ⋯
            await page.locator('#art-back').click();
            const copyFromRow = async () => {
                await card(page, 'p1').locator('.pp-row-more').click();
                await page.locator('#art-row-menu [data-row-act="url"]').click();
            };
            await copyFromRow();
            await expect(toastOf(say || '記事の URL をコピーしました。')).toBeVisible();
            expect(await copied(page)).toEqual(say ? [] : [URL_OF('p1')]);
            if (!say) return;
            Object.assign(hub, { pushGate: [], articleStates: {} }); // 管理画面で公開した
            await copyFromRow();
            await expect(toastOf('記事の URL をコピーしました。')).toBeVisible();
            expect(await copied(page)).toEqual([URL_OF('p1')]);
        });
    }

    for (const { name, text, href } of [
        { name: '公開待ち', text: '公開待ち：Asayake Reads での名前が未設定です。管理画面で名前を入力すると公開されます。', href: SETTINGS_URL },
        { name: '非公開', text: '非公開のままです。公開するには、管理画面で「公開する」を選びます。', href: READS_ADMIN_URL }
    ]) {
        test(`⑧ push の後の面: ${name} → URL と［コピー］を出さず、理由と管理画面へのリンクを出す。一覧へ戻ると札も合う`, async ({ page }) => {
            // 面の［pushする］は、本が無いと押せない
            const withBook = (a) => ({ ...a, blocks: [...a.blocks, { id: 'bk', type: 'book', asin: 'B000000001', show: { shortMemo: true } }] });
            const hub = await boot(page, { hub: STATES[name].hub, articles: [withBook(changed('c1')), mk('n1')] });
            await card(page, 'c1').locator('.pp-card-art').click();
            await enterArtEdit(page);
            await page.locator('#art-publish-header:visible, #art-bar-publish:visible').first().click();
            await expect(page.locator('#art-pub-go')).toBeEnabled();
            await page.locator('#art-pub-go').click();
            await expect.poll(async () => {
                if (await page.locator('.cfm-box').isVisible()) await page.click('.cfm-ok');
                return (hub.publishes || []).length;
            }).toBe(1);
            const box = page.locator('#art-pub-done');
            await expect(box.locator('#art-pub-private')).toHaveText(text);
            await expect(box.locator('#art-pub-private a')).toHaveAttribute('href', href);
            await expect(box.locator('#art-pub-url')).toBeHidden();
            await expect(box.locator('#art-pub-copy')).toBeHidden();
            await page.locator('#art-fin-to-list').click();
            await expect(card(page, 'c1').locator('.pp-status').first()).toHaveText('push済');
            await expect(wait(page)).toHaveCount(name === '公開待ち' ? 1 : 0);
        });
    }

    // 札の字は見えている箱の中に在り、「…」に重ならない。カードの高さと1つ目の札の高さは、状態が違っても同じ
    const measure = (page) => page.locator('#art-list .pp-card').evaluateAll((els) => els.map((c) => {
        const box = c.getBoundingClientRect(), more = c.querySelector('.pp-row-more'), m = more.getBoundingClientRect();
        const rects = [...c.querySelectorAll('.pp-card-status .pp-status')].flatMap((s) => { const g = document.createRange(); g.selectNodeContents(s); return [...g.getClientRects()]; }).filter((r) => r.width);
        more.scrollIntoView({ block: 'center' });
        const q = more.getBoundingClientRect(), x = q.left + q.width / 2;
        return {
            id: c.dataset.id, gap: m.left - Math.max(...rects.map((r) => r.right)), below: Math.max(...rects.map((r) => r.bottom)) - box.bottom,
            left: Math.min(...rects.map((r) => r.left)) - box.left, top: c.offsetTop, height: Math.round(box.height * 10) / 10, more: [m.width, m.height],
            hit44: [q.top - 3.5, q.bottom + 3.5].every((y) => more.contains(document.elementFromPoint(x, y)))
        };
    }));
    for (const width of [320, 360, 390, 1280, 1600]) {
        test(`⑨ 幅${width}: 一番長い札が「…」に重ならず、カードの高さが揃い、横にはみ出さない (「…」は見た目36・押せる範囲44)`, async ({ page }) => {
            const articles = [changed('c1'), changed('c3'), pushed('p1'), mk('n1')];
            await boot(page, { hub: { pushGate: ['name'] }, width, articles });
            await expect(wait(page)).toHaveCount(3);
            await page.evaluate(() => document.fonts.ready);
            const cs = await measure(page);
            expect(cs).toHaveLength(4);
            for (const c of cs) {
                expect(c.gap, c.id).toBeGreaterThanOrEqual(5.5);
                expect(c.below, c.id).toBeLessThanOrEqual(0.5);
                expect(c.left, c.id).toBeGreaterThanOrEqual(-0.5);
                expect(c.more, c.id).toEqual([36, 36]);
                expect(c.hit44, c.id).toBe(true);
            }
            // 高さは、横に並んだカードどうしで揃える (1列の時は、字の広い書体で札が2行になると、そのカードだけ高くなる)
            for (const c of cs) expect(c.height, c.id).toBe(cs.find((o) => o.top === c.top).height);
            expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
            const n = await note(page).evaluate((el) => { const r = el.getBoundingClientRect(); return [r.left, innerWidth - r.right, el.scrollWidth - el.clientWidth]; });
            expect(Math.min(n[0], n[1])).toBeGreaterThanOrEqual(0);
            expect(n[2]).toBeLessThanOrEqual(0);
        });
    }
});
