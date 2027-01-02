// イシュー#1210 (設計書24 の L-5 の仕事5): 「仕上げと送信」と、その上の1枚 (見た目・広告・送り先・並び順・ブロックを追加) の形と字、
// 本人の Amazon アソシエイト ID の欄、そして「書く → 見た目・タグ・広告・送り先 → 設定へ移って戻る → 送信の手前」の通し。
// タグの面の中身は art-tag-sheet-1210、設定へ移る道は art-settings-return-1210。
import { test, expect } from './helpers/test-base.js';
import { art, longArticle, bootFaces, openArticle, reloadAndOpen, face, openFace, openSheet, closeX, pressOutside, leaveSettings, isRed, rect, SHEETS } from './helpers/art-finish-faces.js';
import { getArtDraft, canvas, fillArtTitle, flushArtSaveAndRemote } from './helpers/art-editor.js';
import { failHubWritesForTest } from './helpers/gate-hub.js';
import { loadedPluginIds } from './helpers/plugin-store.js';

const ID = '#setting-affiliate-id';
const ERR = '使える字は半角の英数字・-・_、32字までです。';
const PHONE = { width: 390, height: 844 };
const PC = { width: 1280, height: 800 };
const savedTag = (st) => st.savedSettings().affiliateId || '';
const noCover = (n) => Array.from({ length: n }, (_, i) => ({ asin: `B0NC${String(i).padStart(6, '0')}`, title: `表紙の無い本の長い題名その${i + 1}`, authors: '著者', acquiredTime: 1700000000000 + i, readStatus: 'READ', productImage: '', source: 'fixture', addedDate: 1700000000000 }));
const manyTags = Array.from({ length: 30 }, (_, i) => art('m' + i, '記事' + i, { tags: ['多いタグ' + i] }));
async function openList(page) {
    await page.evaluate(() => window.bookshelf.openPublishPagesModal());
    await expect(page.locator('#art-list .pp-card').first()).toBeVisible();
}
async function openAdd(page, which = 'last') {
    const btn = canvas(page).locator('.art-cv-ins-btn')[which]();
    await btn.scrollIntoViewIfNeeded();
    await expect(async () => {
        if (!(await page.locator('#art-add-sheet').isVisible())) await btn.click({ timeout: 2000 });
        await expect(page.locator('#art-add-sheet')).toBeVisible({ timeout: 2000 });
    }).toPass({ timeout: 15000 });
    return btn;
}

for (const vp of [PHONE, PC]) {
    const phone = vp.width < 901;
    test.describe(`「仕上げと送信」の上の1枚 (イシュー#1210・${vp.width})`, () => {
        test.use({ viewport: vp, hasTouch: phone });

        // ---- 形 (候16・外50・外40) ----
        for (const [name, sel, open] of [
            ['見た目', SHEETS.look, (p) => openSheet(p, 'look')], ['タグ', SHEETS.tag, (p) => openSheet(p, 'tag')],
            ['広告', SHEETS.ad, (p) => openSheet(p, 'ad')], ['送り先', SHEETS.target, (p) => openSheet(p, 'target')],
            ['並び順', '#art-list-sheet', async (p) => p.locator('#art-list-sort-btn').click()], ['ブロックを追加', '#art-add-sheet', (p) => openAdd(p)],
        ]) test(`${name}: 右上は × (見た目36・押せる44) で、押すと閉じる。［完了］は無い。題と × は送っても上に残る`, async ({ page }) => {
            await bootFaces(page, { target: 'github', articles: [art('artA', '冬の散歩', { tags: ['散歩'] }), ...manyTags] });
            if (name === '並び順') await openList(page); else await openArticle(page);
            await open(page);
            const panel = page.locator(`${sel} .art-add-sheet-panel`);
            await expect(panel).toBeVisible();
            await expect(panel.getByRole('button', { name: '完了', exact: true })).toHaveCount(0);
            const x = closeX(page, sel);
            await expect(x).toHaveCount(1);
            const r = await rect(x);
            expect.soft([Math.round(r.width), Math.round(r.height)]).toEqual([36, 36]);
            expect.soft(await x.evaluate((el) => {
                const b = el.getBoundingClientRect(); const cx = (b.left + b.right) / 2; const cy = (b.top + b.bottom) / 2;
                return [[-21, 0], [21, 0], [0, -21], [0, 21]].every(([dx, dy]) => { const t = document.elementFromPoint(cx + dx, cy + dy); return !!t && el.contains(t); });
            }), '押せる44').toBe(true);
            await panel.evaluate((el) => { for (const e of [el, ...el.querySelectorAll('*')]) if (/(auto|scroll)/.test(getComputedStyle(e).overflowY)) e.scrollTop = e.scrollHeight; });
            expect(Math.abs((await rect(x)).top - r.top), '送っても × が動かない').toBeLessThan(2);
            await x.click();
            await expect(page.locator(sel)).toBeHidden();
        });

        test('面を開くとフォーカスが中へ入り、Esc は上の1枚だけを閉じて、押した行へ戻る。面の端は画面の外へ出ない (360 でも)', async ({ page }) => {
            if (phone) await page.setViewportSize({ width: 360, height: 740 });
            await bootFaces(page, { plan: 'plus' });
            await openArticle(page);
            const check = async (sel, back) => {
                await expect.poll(() => page.evaluate((s) => !!document.activeElement.closest(s), sel), { message: `${sel} の中` }).toBe(true);
                const r = await rect(page.locator(`${sel} .art-add-sheet-panel`));
                const v = page.viewportSize();
                expect(r.left >= 0 && r.right <= v.width && r.top >= 0 && r.bottom <= v.height, `${sel} ${JSON.stringify(r)}`).toBe(true);
                expect(await page.locator(`${sel} .art-add-sheet-panel`).evaluate((el) => el.scrollWidth - el.clientWidth), `${sel} の横の送り`).toBe(0);
                await page.keyboard.press('Escape');
                await expect(page.locator(sel)).toBeHidden();
                if (back) await expect.poll(() => page.evaluate(() => document.activeElement.id)).toBe(back);
            };
            for (const [k, back] of [['look', 'art-look-btn'], ['tag', 'art-tag-row'], ['ad', 'art-fin-ad-row'], ['target', 'art-pub-target-change']]) {
                await openFace(page);
                await page.locator('#' + back).focus();
                await openSheet(page, k);
                await check(SHEETS[k], back);
                await expect(face(page)).toBeVisible();
            }
            await page.keyboard.press('Escape');
            await expect(face(page)).toBeHidden();
            await openAdd(page);
            await check('#art-add-sheet');
            await expect(page.locator('#art-edit-view')).toBeVisible();
            await openList(page);
            await page.locator('#art-list-sort-btn').click();
            await check('#art-list-sheet', 'art-list-sort-btn');
        });

        if (!phone) {
            for (const k of ['tag', 'ad', 'target']) test(`${k} の面は画面の真ん中の小窓 (幅440・上限88dvh)`, async ({ page }) => {
                await bootFaces(page, { articles: [art('artA', '冬の散歩', { tags: ['散歩'] }), ...manyTags] });
                await openArticle(page);
                await openSheet(page, k);
                const r = await rect(page.locator(`${SHEETS[k]} .art-add-sheet-panel`));
                expect(Math.round(r.width)).toBe(440);
                expect(Math.abs((r.left + r.right) / 2 - vp.width / 2)).toBeLessThan(2);
                expect(Math.abs((r.top + r.bottom) / 2 - vp.height / 2)).toBeLessThan(2);
                expect(r.height).toBeLessThanOrEqual(vp.height * 0.88 + 1);
            });
            test('並び順は［並び順］のすぐ下に開く', async ({ page }) => {
                await bootFaces(page);
                await openList(page);
                const b = await rect(page.locator('#art-list-sort-btn'));
                await page.locator('#art-list-sort-btn').click();
                const p = await rect(page.locator('#art-list-sheet .art-add-sheet-panel'));
                expect(p.top - b.bottom).toBeGreaterThanOrEqual(0);
                expect(p.top - b.bottom).toBeLessThanOrEqual(12);
                expect(p.left <= b.right && p.right >= b.left).toBe(true);
            });
            test('ブロックを追加は、押した＋のすぐ下に開く', async ({ page }) => {
                await bootFaces(page);
                await openArticle(page);
                const btn = await openAdd(page, 'first'); // 一番上の＋＝下に空きが在る
                const a = await btn.boundingBox(); // 枠の中の要素でも画面の座標で返る
                const q = await rect(page.locator('#art-add-sheet .art-add-sheet-panel'));
                expect(q.top - (a.y + a.height)).toBeGreaterThanOrEqual(0);
                expect(q.top - (a.y + a.height)).toBeLessThanOrEqual(12);
                expect(q.left <= a.x + a.width && q.right >= a.x).toBe(true);
            });
        }

        // ---- 広告 (外34)・送り先 (外53) ----
        test('広告: ID が未登録の時は丸を出さず「ID：未登録」と［自分の ID を登録する］、その下に「付けない」', async ({ page }) => {
            await bootFaces(page, { plan: 'plus' });
            await openArticle(page);
            const s = await openSheet(page, 'ad');
            await expect(s.locator('input[type="radio"]')).toHaveCount(0);
            await expect(s).toContainText('ID：未登録');
            await expect(s.getByRole('checkbox', { name: '付けない' })).not.toBeChecked();
            await s.getByRole('checkbox', { name: '付けない' }).check();
            expect((await getArtDraft(page)).adTag).toBe('none');
            await s.getByRole('checkbox', { name: '付けない' }).uncheck();
            expect((await getArtDraft(page)).adTag).toBe('own');
            await s.getByRole('button', { name: '自分の ID を登録する' }).click();
            await expect(page.locator(ID)).toBeVisible();
        });
        test('広告: 送り先が GitHub で ID が未登録の時は「付けない」を出さない', async ({ page }) => {
            await bootFaces(page, { target: 'github' });
            await openArticle(page);
            const s = await openSheet(page, 'ad');
            await expect(s.locator('input[type="radio"], input[type="checkbox"]')).toHaveCount(0);
            await expect(s).toContainText('ID：未登録');
        });
        test('広告: ID を登録済みの時は、今の2つの丸のまま', async ({ page }) => {
            await bootFaces(page, { plan: 'plus', tag: 'mine-22' });
            await openArticle(page);
            const s = await openSheet(page, 'ad');
            await expect(s.locator('input[type="radio"]')).toHaveCount(2);
            await expect(s).toContainText('mine-22');
        });
        test('送り先: GitHub を選んで未連携の時は、選ぶ欄を出さず「GitHub が未連携です。［設定で連携］」の1つだけ', async ({ page }) => {
            await bootFaces(page, { target: 'github' });
            await openArticle(page);
            const s = await openSheet(page, 'target');
            await expect(s.locator('#publish-repo-select')).toBeHidden();
            await expect(s.locator('#art-pub-github-link')).toHaveText(/^GitHub が未連携です。\s*設定で連携$/);
            await expect(s.getByText('公開先リポジトリ')).toBeHidden();
            await expect(s.getByText('リポジトリの作り方と公開URL')).toBeHidden();
        });

        // ---- ID の欄 (候34) ----
        test('ID の欄: 使えない字・33字は、欄の字を変えず、保存せず、赤い字で理由を出す。正しい字で消えて保存される', async ({ page }) => {
            const st = await bootFaces(page, { plan: 'plus' });
            await openArticle(page);
            const s = await openSheet(page, 'target');
            const i = page.locator(ID);
            await expect(s.getByText(ERR)).toBeHidden();
            for (const bad of ['わたし-22', 'my tag-22', 'a'.repeat(33)]) {
                await i.fill(bad);
                await i.press('Tab');
                await expect(i).toHaveValue(bad);
                await expect(i).toHaveAttribute('aria-invalid', 'true');
                await expect(s.getByText(ERR)).toBeVisible();
                expect(await isRed(s.getByText(ERR))).toBe(true);
            }
            await flushArtSaveAndRemote(page);
            expect(savedTag(st)).toBe('');
            await i.fill(' mine-22 ');
            await i.press('Tab');
            await expect(i).toHaveValue('mine-22');
            await expect(s.getByText(ERR)).toBeHidden();
            await expect(i).not.toHaveAttribute('aria-invalid', 'true');
            await expect.poll(() => savedTag(st), { timeout: 15000 }).toBe('mine-22');
            await expect.poll(() => st.hub.affiliateTag).toBe('mine-22');
        });

        const WAYS = {
            '×': async (page) => page.locator('#art-target-sheet-done').click(),
            '外側': async (page) => pressOutside(page, SHEETS.target),
            'Esc': async (page) => page.keyboard.press('Escape'),
            '「戻る」': async (page) => page.goBack(),
            '設定へ移って戻る': async (page) => { // 設定への口は、送り先が GitHub で未連携の時の案内に在る
                await page.locator('#art-pub-github-link [data-settings]').click();
                await leaveSettings(page);
                await expect(face(page)).toBeVisible();
            },
            '読み直す': async (page) => reloadAndOpen(page),
            '別の端末の変更が届く': async (page, st) => {
                st.other((a) => { if (a.id === 'artA') { a.tags = ['別の端末']; a.updatedAt = '2026-11-02T00:00:00.000Z'; } });
                await flushArtSaveAndRemote(page);
            },
            '保存に失敗する': async (page, st) => { failHubWritesForTest(st.hub, 2); await flushArtSaveAndRemote(page).catch(() => {}); },
        };
        for (const [name, way] of Object.entries(WAYS)) test(`ID の欄に打った字は、${name}でも消えない (誤った字は欄に残る・正しい字は保存される)`, async ({ page }) => {
            const st = await bootFaces(page, name === '設定へ移って戻る' ? { target: 'github' } : { plan: 'plus' });
            await openArticle(page);
            for (const [typed, saved] of [['わたし-22', ''], ['mine-22', 'mine-22']]) {
                if (!(await page.locator(SHEETS.target).isVisible())) await openSheet(page, 'target');
                await page.locator(ID).fill(typed);
                await way(page, st);
                if (!(await page.locator(SHEETS.target).isVisible())) await openSheet(page, 'target');
                await expect.soft(page.locator(ID), typed).toHaveValue(typed);
                if (saved) { await page.locator(ID).press('Tab'); await expect.poll(() => savedTag(st), { timeout: 30000 }).toBe(saved); }
                else expect.soft(savedTag(st)).toBe('');
            }
        });

        // ---- 見た目・出る姿 (外39・外38・外51・言2・07弱い所1) ----
        test('見た目: 字を打つ欄は無い (配色が13色の時も)', async ({ page }) => {
            await bootFaces(page);
            await expect.poll(() => loadedPluginIds(page), { timeout: 30000 }).toContain('article-colors');
            await openArticle(page);
            const s = await openSheet(page, 'look');
            await expect(s.locator('[data-look-kind="color"]')).toHaveCount(13);
            await expect(s.locator('input')).toHaveCount(0);
            await expect(page.locator('.art-look-search:visible')).toHaveCount(0);
        });
        test('見た目: 配色は地の色の名前、テンプレートは「表紙」で呼ぶ', async ({ page }) => {
            await bootFaces(page);
            await expect.poll(() => loadedPluginIds(page), { timeout: 30000 }).toContain('article-colors');
            await openArticle(page);
            const s = await openSheet(page, 'look');
            await expect(s.locator('[data-look-kind="color"]')).toHaveCount(13);
            const names = (await s.locator('[data-look-id]').allInnerTexts()).map((t) => t.replace(/Aa/, '').trim());
            for (const n of ['表紙を大きく', '文章に表紙を添える', '番号つきで並べる', '金・薄青地', '水色・ベージュ地', 'ライム・薄紫地', 'ローズ・薄緑地']) expect.soft(names).toContain(n);
            expect(names.join()).not.toMatch(/・色地|書影/);
        });
        test('見た目の面を開いた時と替えた時に、出る姿を1冊目の表紙まで送る', async ({ page }) => {
            await bootFaces(page, { articles: [longArticle()] });
            await openArticle(page);
            const s = await openSheet(page, 'look');
            // 題の字の左端は、下の節の名前 (テンプレート) とそろう
            const x = (sel) => s.locator(sel).first().evaluate((el) => { const g = document.createRange(); g.selectNodeContents(el); return Math.round(g.getBoundingClientRect().left); });
            expect(await x('.art-add-sheet-hd')).toBe(await x('.art-lk-sec'));
            const top = () => page.frameLocator('#art-fin-frame').locator('.bk-cover').first().evaluate((el) => { const t = Math.round(el.getBoundingClientRect().top); return t >= 0 && t <= 40 ? '上' : t; });
            await expect.poll(top, { message: '開いた時' }).toBe('上');
            for (const q of ['[data-look-kind="layout"][aria-checked="false"]', '[data-look-kind="color"][aria-checked="false"]']) {
                const look = await page.locator('#art-fin-frame').getAttribute('data-look');
                await s.locator(q).first().click();
                await expect.poll(() => page.locator('#art-fin-frame').getAttribute('data-look')).not.toBe(look);
                await expect.poll(top, { message: '替えた時' }).toBe('上');
            }
        });
        // iPhone の模擬 (isMobile) は、途中で幅を変えても中の幅 (matchMedia) が元のまま＝幅を変えるこの1本だけ模擬を外す
        test.describe('幅を変える', () => {
            test.use({ isMobile: false });
            test('［PC幅］はスマホでは出ない。PC幅のまま狭くなったらスマホ幅へ戻る', async ({ page }) => {
                await bootFaces(page);
                await openArticle(page);
                await openFace(page);
                const pc = page.locator('#art-fin-w-pc');
                if (phone) { await expect(pc).toBeHidden(); return; }
                await pc.click();
                await expect(pc).toHaveAttribute('aria-pressed', 'true');
                await page.setViewportSize(PHONE);
                await expect(pc).toBeHidden();
                await expect(page.locator('#art-fin-w-sp')).toHaveAttribute('aria-pressed', 'true');
            });
        });
        test('出る姿を組むのに1秒を超えたら「出る姿を作成中」が出て、できたら消える', async ({ page }) => {
            await bootFaces(page);
            await openArticle(page);
            await page.evaluate(() => {
                const g = window.bookshelf.publishArticleGenerator; const real = g.build.bind(g); const held = [];
                window.__go1210 = () => { g.build = real; held.forEach((r) => r()); };
                g.build = async (...a) => { await new Promise((r) => held.push(r)); return real(...a); };
            });
            await page.locator('#art-publish-header').click();
            const msg = page.locator('#art-fin-pv').getByText('出る姿を作成中');
            await expect(msg).toBeVisible();
            await page.evaluate(() => window.__go1210());
            await expect(msg).toBeHidden();
            await expect(page.frameLocator('#art-fin-frame').locator('h1')).toBeVisible();
        });
        test('「出る姿を作成中」のまま止まった時は、［再試行］に替わる', async ({ page }) => {
            await bootFaces(page);
            await openArticle(page);
            await page.evaluate(() => { window.bookshelf.publishArticleGenerator.build = () => new Promise(() => {}); });
            await page.clock.install();
            await page.locator('#art-publish-header').click();
            await expect(page.locator('#art-fin-pv-busy')).toBeVisible();
            await page.clock.fastForward(21000); // 止まったと見なすのは20秒
            await expect(page.locator('#art-fin-pv-stall')).toBeVisible();
            await expect(page.locator('#art-fin-pv-busy')).toBeHidden();
        });
        test('足りない物の行: 表紙の無い本のタイトルを並べ、「送信はできます。表紙の代わりにタイトルが出ます。」', async ({ page }) => {
            const books = noCover(7);
            const blocks = books.map((b, i) => ({ id: 'n' + i, type: 'book', asin: b.asin, show: { shortMemo: false, rating: false } }));
            await bootFaces(page, { books, articles: [art('artA', '冬の散歩', { blocks })] });
            await openArticle(page);
            await openFace(page);
            const r = page.locator('.art-pub-check-row[data-check="cover"]');
            if (!(await r.isVisible())) await page.locator('#art-pub-check-sum').click(); // 送信を止める物が無い時は畳んである
            await expect(r).toBeVisible();
            await expect(r).toContainText('表紙の無い本が7冊あります');
            for (const b of books.slice(0, 5)) await expect(r).toContainText(b.title);
            await expect(r).not.toContainText(books[5].title);
            await expect(r).toContainText('ほか2冊');
            await expect(r).toContainText('送信はできます。表紙の代わりにタイトルが出ます。');
            await expect(r).not.toContainText('書影');
            expect(await r.evaluate((el) => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
        });

        // ---- 通し (完了の条件2) ----
        test('通し: 書く → 見た目 → タグ → 広告 → 送り先 → 設定へ移って戻る → 送信の手前。打った物が1つも消えない', async ({ page }) => {
            test.setTimeout(90000);
            const st = await bootFaces(page, { plan: 'plus' });
            await openArticle(page);
            await fillArtTitle(page, '灯台までの道');
            const look = await openSheet(page, 'look');
            await look.locator('[data-look-kind="layout"][data-look-id="book-c-shelf-c"]').click();
            await closeX(page, SHEETS.look).click();
            await openSheet(page, 'tag');
            await page.locator('#art-tag-new').fill('冬の海');
            await page.locator('#art-tag-sheet-done').click();
            await openSheet(page, 'target');
            await page.locator(ID).fill('mine-22');
            await page.locator('#art-target-sheet-done').click();
            const ad = await openSheet(page, 'ad');
            await ad.locator('input[type="radio"][value="none"]').check();
            await page.locator('#art-ad-sheet-done').click();
            await openSheet(page, 'target');
            await page.locator('#publish-target-select').selectOption('github');
            await page.locator('#art-pub-github-link [data-settings]').click();
            await leaveSettings(page);
            await expect(face(page)).toBeVisible();
            await openSheet(page, 'target');
            await page.locator('#publish-target-select').selectOption('hub');
            await expect(page.locator(ID)).toHaveValue('mine-22');
            await page.locator('#art-target-sheet-done').click();
            await expect(page.locator('#art-tag-row-val')).toHaveText('散歩・冬の海');
            await expect(page.locator('#art-pub-go')).toBeEnabled();
            const d = await getArtDraft(page);
            expect({ title: d.title, tags: d.tags, layout: d.theme.layout, adTag: d.adTag }).toEqual({ title: '灯台までの道', tags: ['散歩', '冬の海'], layout: 'book-c-shelf-c', adTag: 'none' });
            await expect.poll(() => { const a = st.saved().find((x) => x.id === 'artA'); return [a.title, a.tags.join(), a.theme.layout, a.adTag].join('|'); }, { timeout: 15000 }).toBe('灯台までの道|散歩,冬の海|book-c-shelf-c|none');
            expect(st.hub.requests.filter((r) => /^\/publish$/.test(r.path)), '送信はしていない').toHaveLength(0);
        });
    });
}
