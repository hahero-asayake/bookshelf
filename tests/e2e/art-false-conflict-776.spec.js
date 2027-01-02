// イシュー#776: 1台だけで書いているのに「この記事は他の場所で更新されています」が出ていた（2026-11-24 06:12 iPhone）。
// 芯：記事を書く入口を開くたびの読み直しが、起動時の木の一覧と端末の写しから古い中身を返し、照合の控え(sha)まで巻き戻す
// → 次の保存が 409 → 誤った衝突。A1（照合の控えは前にしか進まない）で出なくなる。切り替え bookshelf.flag.saveQueue='0' で前の形（出る）。
// あわせて上部バーの表示（#776 step5）：390px で ←・状態・⋯ が重ならない／エディタが見えている間は toast を出さない／
// 通信断で送れなかった記事が、通信が戻ってから「もう一度保存」で届く。切り替え artStatusFit='0' で前の形。
// iPhone 13 の画面・タッチで流す（webkit は playwright.config の webkit project が流す）。
import { test, expect } from './helpers/test-base.js';
import { devices } from '@playwright/test';
import { bootAppForTest } from './helpers/gate-setup.js';
import { waitForHubStartupForTest } from './helpers/gate-hub.js';
import { createMockGitHubForTest, seedGitHubDataForTest, seedGitHubLoginForTest, mockGitHubForTest } from './helpers/gate-github.js';
import { fillArtTitle } from './helpers/art-editor.js';

const { defaultBrowserType: _b, ...iphone } = devices['iPhone 13'];
test.use(iphone);

const ART = 'private/publish/articles.json';
const OLD = { articles: [{ id: 'old1', slug: 'old1', title: '前からある記事', blocks: [], status: 'draft', createdAt: '2026-11-01T00:00:00.000Z', updatedAt: '2026-11-01T00:00:00.000Z' }] };
const CONFLICT = '他の場所で更新されています';

function ghCommit(state, path, content) {
    const next = (p) => { state.seq += 1; return `${p}${String(state.seq).padStart(39, '0')}`; };
    const map = new Map(state.trees.get(state.commits.get(state.head).tree));
    const b = next('b'); state.blobs.set(b, content); map.set(path, b);
    const t = next('t'); state.trees.set(t, map);
    const c = next('c'); state.commits.set(c, { tree: t, parents: [state.head] });
    state.head = c;
}
const ghCur = (state, path) => state.trees.get(state.commits.get(state.head).tree).get(path) || null;

async function bootGitHub(page, { flags = {} } = {}) {
    const gh = createMockGitHubForTest();
    seedGitHubDataForTest(gh);
    ghCommit(gh, ART, JSON.stringify(OLD));
    await seedGitHubLoginForTest(page, gh);
    await mockGitHubForTest(page, gh);
    const st = { abortPuts: false, puts: 0, conflicts: 0 };
    await page.route(`https://api.github.com/repos/${gh.owner}/${gh.repo}/contents/private/publish/articles.json*`, async (route) => {
        const req = route.request();
        if (req.method() === 'PUT') {
            if (st.abortPuts) return route.abort('internetdisconnected');
            st.puts += 1;
            const body = JSON.parse(req.postData() || '{}');
            if (body.sha !== ghCur(gh, ART)) st.conflicts += 1;
        }
        return route.fallback();
    });
    if (Object.keys(flags).length) {
        await page.addInitScript((f) => { for (const [k, v] of Object.entries(f)) localStorage.setItem('bookshelf.flag.' + k, v); }, flags);
    }
    await bootAppForTest(page);
    await waitForHubStartupForTest(page);
    return { st, saved: () => { const s = ghCur(gh, ART); return s ? gh.blobs.get(s) : ''; } };
}

async function openBookDetail(page) {
    await page.locator('[data-mobile-nav="shelves"]').click();
    await expect(page.locator('body')).toHaveClass(/drawer-open/);
    await page.locator('#sidebar-bookshelf-tree .tree-node', { hasText: 'すべて' }).first().click();
    await expect(page.locator('#bookshelf .book-item').first()).toBeVisible();
    await page.locator('#bookshelf .book-item').first().click();
}

// 本の詳細「この本で記事を書く」→ 題を入れる → ← で入口（本の詳細）へ帰る
async function writeFromBook(page, title, { expectClose = true } = {}) {
    await page.locator('.bd-actions .bd-write-article:visible').click({ timeout: 15000 });
    await expect(page.locator('#art-edit-view')).toBeVisible();
    await page.waitForTimeout(800);
    await fillArtTitle(page, title);
    await page.waitForTimeout(800);
    await page.locator('#art-back').click();
    if (expectClose) await expect(page.locator('#art-edit-view')).toBeHidden();
}

test('#776 GitHub: 同じ本から2本続けて書いても「他の場所で更新されています」が出ず、両方の題が保存先へ届く', async ({ page }) => {
    test.setTimeout(120_000);
    const { st, saved } = await bootGitHub(page);
    await openBookDetail(page);
    await writeFromBook(page, '一本目の題776');
    await expect.poll(saved, { timeout: 15000 }).toContain('一本目の題776');
    await writeFromBook(page, '二本目の題776');
    await expect.poll(saved, { timeout: 15000 }).toContain('二本目の題776');
    expect(saved()).toContain('一本目の題776');
    expect(st.conflicts).toBe(0);
    await expect(page.locator('body')).not.toContainText(CONFLICT);
});

test("#776 GitHub: 切り替え saveQueue='0' では前の形（2本目で「他の場所で更新されています」が出る）", async ({ page }) => {
    test.setTimeout(120_000);
    const { st, saved } = await bootGitHub(page, { flags: { saveQueue: '0' } });
    await openBookDetail(page);
    await writeFromBook(page, '一本目の題776');
    await expect.poll(saved, { timeout: 15000 }).toContain('一本目の題776');
    await writeFromBook(page, '二本目の題776', { expectClose: false });
    // 送れないと ← は確認の箱を出す (［キャンセル］でエディタに留まる)＝知らせは上部バー（toast は閉じた後だけ）
    await expect(page.locator('#art-save-status')).toContainText(CONFLICT, { timeout: 15000 });
    expect(st.conflicts).toBeGreaterThan(0);
    // 衝突の知らせでも上部バーは ←・⋯ に重ならない (390px・iPhone のスクリーンショットの崩れ)
    const g = await headerRects(page);
    expect(g.status.l).toBeGreaterThanOrEqual(g.back.r - 0.5);
    expect(g.status.r).toBeLessThanOrEqual(g.more.l + 0.5);
    expect(g.retry.r).toBeLessThanOrEqual(g.more.l + 0.5);
});

// 上部バーの状態の矩形が ←・⋯ と重ならない（横の区間で比べる・状態は ← の右・⋯ の左に収まる）
async function headerRects(page) {
    return page.evaluate(() => {
        const r = (sel) => { const e = document.querySelector(sel); const b = e.getBoundingClientRect(); return { l: b.left, r: b.right, t: b.top, b: b.bottom, w: b.width }; };
        return { back: r('#art-back'), status: r('#art-save-status'), more: r('#art-more-btn'), retry: r('#art-save-retry'), vw: window.innerWidth };
    });
}

test('#776 GitHub 390px: 通信断で保存できない時、上部バーは短い状態だけで ←・⋯ に重ならず toast も出ない。通信が戻ると「もう一度保存」で届く', async ({ page }) => {
    test.setTimeout(120_000);
    const { st, saved } = await bootGitHub(page);
    await openBookDetail(page);
    await page.locator('.bd-actions .bd-write-article:visible').click({ timeout: 15000 });
    await expect(page.locator('#art-edit-view')).toBeVisible();
    await page.waitForTimeout(800);
    st.abortPuts = true;
    await fillArtTitle(page, '通信断の題776');
    await page.waitForTimeout(800);
    await page.locator('#art-back').click(); // ← で今すぐ送る → 送れないので閉じるかを聞く (イシュー#1189)。［キャンセル］でエディタに留まる
    await expect(page.locator('.cfm-overlay')).toContainText('保存できていません', { timeout: 15000 });
    await page.locator('.cfm-cancel').click();
    const status = page.locator('#art-save-status');
    await expect(status).toHaveText('保存できませんでした', { timeout: 15000 });
    await expect(status).toHaveAttribute('title', /保存先への接続を確認/);
    await expect(page.locator('#art-save-retry')).toBeVisible();
    await expect(page.locator('.toast-message', { hasText: '保存できませんでした' })).toHaveCount(0);
    const g = await headerRects(page);
    expect(g.vw).toBe(390);
    expect(g.status.w).toBeGreaterThan(0);
    expect(g.status.l).toBeGreaterThanOrEqual(g.back.r - 0.5);
    expect(g.status.r).toBeLessThanOrEqual(g.more.l + 0.5);
    expect(g.retry.l).toBeGreaterThanOrEqual(g.back.r - 0.5);
    expect(g.retry.r).toBeLessThanOrEqual(g.more.l + 0.5);
    // 通信が戻る → もう一度保存 → 届く
    st.abortPuts = false;
    await page.locator('#art-save-retry').click();
    await expect.poll(saved, { timeout: 15000 }).toContain('通信断の題776');
    await expect(status).not.toHaveClass(/is-error/);
});
