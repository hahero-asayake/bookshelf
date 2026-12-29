// 記事の保存の取りこぼし: 送信が通信の失敗で止まった後、電波が戻った時・タブに戻った時に、何も押さずに送り直す。
// 1台目（この端末）はエディタの保存の経路（_artFlushSave → store.applyEdit → 送信）を通す。
// 電波は context.setOffline（ブラウザの本物の 'online'）。chromium の setOffline は route の模擬を止めないので、
// 保存先へ届かない状態は、模擬より手前の route で articles.json への書き込みを落として作る（GitHub・ハブとも）。
// 見張りは js/bookshelf.js の _watchSyncRecovery の1か所（記事の分もそこから呼ぶ）。
// 通信以外の失敗（他の場所で更新されています・ハブの認証切れ）は、電波が戻っても自動で送らない。
import { test, expect } from './helpers/test-base.js';
import { devices } from '@playwright/test';
import { bootAppForTest } from './helpers/gate-setup.js';
import { waitForHubStartupForTest, createHubStateForTest, seedHubDataForTest, seedHubLoginForTest, mockHubForTest } from './helpers/gate-hub.js';
import { createMockGitHubForTest, seedGitHubDataForTest, seedGitHubLoginForTest, mockGitHubForTest } from './helpers/gate-github.js';
import { getArtDraft, setArtDraftField, flushArtSave, flushArtSaveAndRemote } from './helpers/art-editor.js';

const { defaultBrowserType: _b, ...iphone } = devices['iPhone 13'];
test.use(iphone);

const ART = 'private/publish/articles.json';
const CONFLICT = '他の場所で更新されています';
const FAILED = '保存できませんでした';
const T0 = '2026-11-01T00:00:00.000Z';
const art = (id, title, md) => ({ id, slug: id, title, blocks: [{ id: id + 'b1', type: 'text', markdown: md }], status: 'draft', createdAt: T0, updatedAt: T0 });
const SEED = { articles: [art('art1', '記事の保存', '一段落目\n\n二段落目\n\n三段落目'), art('art2', '別の記事', '別の記事の文')] };

function ghCommit(state, path, content) {
    const next = (p) => { state.seq += 1; return `${p}${String(state.seq).padStart(39, '0')}`; };
    const map = new Map(state.trees.get(state.commits.get(state.head).tree));
    const b = next('b'); state.blobs.set(b, content); map.set(path, b);
    const t = next('t'); state.trees.set(t, map);
    const c = next('c'); state.commits.set(c, { tree: t, parents: [state.head] });
    state.head = c;
}
const ghCur = (state, path) => state.trees.get(state.commits.get(state.head).tree).get(path) || null;

// 保存先（GitHub の模擬・ハブの模擬）を同じ口で読む・書く。
// st.cut='abort' で articles.json への書き込みを通信の失敗にする・st.cut='auth' はハブの認証切れ (401)。
// st.puts は保存先まで届いた articles.json への書き込みの数
async function boot(page, kind, { flags = {} } = {}) {
    const st = { cut: '', puts: 0, publishes: [] };
    let read; let write;
    if (kind === 'github') {
        const gh = createMockGitHubForTest();
        seedGitHubDataForTest(gh);
        ghCommit(gh, ART, JSON.stringify(SEED));
        await seedGitHubLoginForTest(page, gh);
        await mockGitHubForTest(page, gh);
        await page.route(`https://api.github.com/repos/${gh.owner}/${gh.repo}/contents/private/publish/articles.json*`, async (route) => {
            if (route.request().method() === 'PUT') {
                if (st.cut) return route.abort('internetdisconnected');
                st.puts += 1;
            }
            return route.fallback();
        });
        read = () => { const s = ghCur(gh, ART); return s ? gh.blobs.get(s) : ''; };
        write = (json) => ghCommit(gh, ART, JSON.stringify(json));
    } else {
        const hub = createHubStateForTest();
        seedHubDataForTest(hub);
        hub.seq += 1; hub.files.set(ART, { content: JSON.stringify(SEED), etag: `"v${hub.seq}"` });
        await seedHubLoginForTest(page, hub, { method: 'hub' });
        await mockHubForTest(page, hub);
        // 模擬 (mockHubForTest の context.route) より後に掛けた route が先に当たる
        await page.context().route('https://mockhub.test/**', async (route) => {
            const req = route.request();
            const path = decodeURIComponent(new URL(req.url()).pathname);
            const isArtWrite = req.method() !== 'GET' && req.method() !== 'HEAD'
                && (path.endsWith(ART) || (path === '/data/batch' && String(req.postData() || '').includes('publish/articles.json')));
            // 公開の書き出し (POST /publish) を数え、書き出した記事の題を控える
            if (path === '/publish' && req.method() === 'POST') {
                const files = (JSON.parse(req.postData() || '{}').files || []);
                st.publishes.push(files.map((f) => String(f.path || '')).filter((p) => /\.html$/.test(p)));
            }
            if (isArtWrite) {
                if (st.cut === 'auth') return route.fulfill({ status: 401, json: { error: 'unauthorized' } });
                if (st.cut) return route.abort('internetdisconnected');
                st.puts += 1;
            }
            return route.fallback();
        });
        read = () => (hub.files.has(ART) ? hub.files.get(ART).content : '');
        write = (json) => { hub.seq += 1; hub.files.set(ART, { content: JSON.stringify(json), etag: `"v${hub.seq}"` }); };
    }
    if (Object.keys(flags).length) {
        await page.addInitScript((f) => { for (const [k, v] of Object.entries(f)) localStorage.setItem('bookshelf.flag.' + k, v); }, flags);
    }
    await bootAppForTest(page);
    await waitForHubStartupForTest(page);
    const otherDeviceSaves = (fn) => {
        const cur = JSON.parse(read());
        for (const a of cur.articles) fn(a);
        write(cur);
    };
    // 別の端末が記事を消す (読む→その記事を除く→書く)
    const otherDeviceRemoves = (id) => {
        const cur = JSON.parse(read());
        cur.articles = cur.articles.filter((a) => a.id !== id);
        write(cur);
    };
    const savedArticle = (id) => (JSON.parse(read() || '{"articles":[]}').articles || []).find((a) => a.id === id) || null;
    return { st, saved: read, otherDeviceSaves, otherDeviceRemoves, savedArticle };
}

async function openArticle(page, id) {
    await page.evaluate((id) => { location.hash = '#/publish/' + id; }, id);
    await expect(page.locator('#art-edit-view')).toBeVisible({ timeout: 15000 });
    await expect.poll(async () => ((await getArtDraft(page)) || {}).id, { timeout: 15000 }).toBe(id);
    await page.waitForTimeout(500);
}

async function editTextAndSave(page, md) {
    const blocks = (await getArtDraft(page)).blocks;
    blocks[0].markdown = md;
    await setArtDraftField(page, 'blocks', blocks);
    await flushArtSaveAndRemote(page);
}

const status = (page) => page.locator('#art-save-status');

async function expectRecovered(page, b, text) {
    await expect.poll(b.saved, { timeout: 15000 }).toContain(text);
    await expect(status(page)).not.toHaveClass(/is-error/);
    await expect(page.locator('#art-save-retry')).toBeHidden();
}

// タブに戻った (電波あり)
const backToTab = (page) => page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));

for (const kind of ['github', 'hub']) {
    const label = kind === 'github' ? 'GitHub' : 'ハブ';

    test(`${label}: 電波なしで保存に失敗した記事は、電波が戻ると何も押さずに保存先へ届く`, async ({ page, context }) => {
        test.setTimeout(90_000);
        const b = await boot(page, kind);
        await openArticle(page, 'art1');
        b.st.cut = 'abort';
        await context.setOffline(true);
        await editTextAndSave(page, '一段落目（電波なしで直した）\n\n二段落目\n\n三段落目');
        await expect(status(page)).toHaveText(FAILED, { timeout: 15000 });
        expect(b.saved()).not.toContain('電波なしで直した');
        b.st.cut = '';
        await context.setOffline(false);
        await expectRecovered(page, b, '一段落目（電波なしで直した）');
    });

    test(`${label}: 失敗の後にエディタを閉じて一覧にいても、電波が戻ると届き、一覧の失敗の帯が消える`, async ({ page, context }) => {
        test.setTimeout(90_000);
        const b = await boot(page, kind);
        await openArticle(page, 'art1');
        b.st.cut = 'abort';
        await context.setOffline(true);
        await editTextAndSave(page, '一段落目（閉じた後に届く）\n\n二段落目\n\n三段落目');
        await expect(status(page)).toHaveText(FAILED, { timeout: 15000 });
        // 閲覧の状態のエディタは保存の失敗が残っていても閉じられる (公開の一覧ごと閉じる)。開き直すと送れず一覧に帯が出る
        await page.keyboard.press('Escape');
        await expect(page.locator('#publish-pages-modal')).toBeHidden({ timeout: 15000 });
        await page.evaluate(() => { location.hash = '#/publish'; });
        await expect(page.locator('#art-edit-view')).toBeHidden({ timeout: 15000 });
        await expect(page.locator('#art-store-notice')).toContainText('保存できていない変更があります', { timeout: 15000 });
        b.st.cut = '';
        await context.setOffline(false);
        await expect.poll(b.saved, { timeout: 15000 }).toContain('一段落目（閉じた後に届く）');
        // 記事の帯の行が消える (帯ごと隠れるか、本体の同期の知らせの行だけが残る＝その行は別の仕組みで描くのでここでは見ない。
        // 帯を隠す時は中の文を書き換えないので、隠れているかと文の両方で見る)
        await expect.poll(() => page.evaluate(() => {
            const el = document.getElementById('art-store-notice');
            const t = document.getElementById('art-store-notice-text');
            return !!el && (el.hidden || !(t && t.textContent.includes('保存できていない変更があります')));
        }), { timeout: 15000 }).toBe(true);
    });

    test(`${label}: 電波の切り替えが短く2回続いても、送り直しは1回`, async ({ page, context }) => {
        test.setTimeout(90_000);
        const b = await boot(page, kind);
        await openArticle(page, 'art1');
        b.st.cut = 'abort';
        await context.setOffline(true);
        await editTextAndSave(page, '一段落目（2回の切り替え）\n\n二段落目\n\n三段落目');
        await expect(status(page)).toHaveText(FAILED, { timeout: 15000 });
        b.st.cut = '';
        await context.setOffline(false);
        await context.setOffline(true);
        await context.setOffline(false);
        await expectRecovered(page, b, '一段落目（2回の切り替え）');
        await page.waitForTimeout(2500);
        expect(b.st.puts).toBe(1);
    });

    test(`${label}: 通信の失敗の後、タブに戻った時 (電波あり) にも送り直す`, async ({ page }) => {
        test.setTimeout(90_000);
        const b = await boot(page, kind);
        await openArticle(page, 'art1');
        b.st.cut = 'abort';
        await editTextAndSave(page, '一段落目（タブに戻った）\n\n二段落目\n\n三段落目');
        await expect(status(page)).toHaveText(FAILED, { timeout: 15000 });
        b.st.cut = '';
        await backToTab(page);
        await expectRecovered(page, b, '一段落目（タブに戻った）');
    });
}

for (const flag of ['artMerge', 'ownWriteMatch']) {
    test(`GitHub: 切り替え ${flag}='0' の時は、通信の失敗の後に電波が戻っても自動で送らない (前の形)`, async ({ page, context }) => {
        test.setTimeout(90_000);
        const b = await boot(page, 'github', { flags: { [flag]: '0' } });
        await openArticle(page, 'art1');
        b.st.cut = 'abort';
        await context.setOffline(true);
        await editTextAndSave(page, '一段落目（前の形）\n\n二段落目\n\n三段落目');
        await expect(status(page)).toHaveText(FAILED, { timeout: 15000 });
        b.st.cut = '';
        await context.setOffline(false);
        await backToTab(page);
        await page.waitForTimeout(3000);
        expect(b.st.puts).toBe(0);
        expect(b.saved()).not.toContain('一段落目（前の形）');
        await expect(page.locator('#art-save-retry')).toBeVisible();
    });
}

test(`GitHub: 失敗が「${CONFLICT}」の時は、電波が戻っても自動で送らない (切り替え artMerge='0')`, async ({ page, context }) => {
    test.setTimeout(90_000);
    const b = await boot(page, 'github', { flags: { artMerge: '0' } });
    await openArticle(page, 'art1');
    b.otherDeviceSaves((a) => { if (a.id === 'art1') { a.blocks[0].markdown = '一段落目\n\n二段落目\n\n三段落目（別の端末）'; a.updatedAt = '2026-11-02T00:00:00.000Z'; } });
    await editTextAndSave(page, '一段落目（この端末）\n\n二段落目\n\n三段落目');
    await expect(status(page)).toContainText(CONFLICT, { timeout: 15000 });
    const before = b.st.puts;
    await context.setOffline(true);
    await context.setOffline(false);
    await backToTab(page);
    await page.waitForTimeout(3000);
    expect(b.st.puts).toBe(before);
    expect(b.saved()).not.toContain('一段落目（この端末）');
    expect(b.saved()).toContain('三段落目（別の端末）');
});

test('ハブ: 失敗が認証切れの時は、電波が戻っても自動で送らない', async ({ page, context }) => {
    test.setTimeout(90_000);
    const b = await boot(page, 'hub');
    await openArticle(page, 'art1');
    b.st.cut = 'auth';
    await editTextAndSave(page, '一段落目（認証切れ）\n\n二段落目\n\n三段落目');
    await expect(status(page)).toHaveClass(/is-error/, { timeout: 15000 });
    b.st.cut = '';
    await context.setOffline(true);
    await context.setOffline(false);
    await backToTab(page);
    await page.waitForTimeout(3000);
    expect(b.st.puts).toBe(0);
    expect(b.saved()).not.toContain('一段落目（認証切れ）');
});

// 前の形 (切り替え '0') で保存先とぶつかって止めた後: 次の入力の自動の送信では送らない (相手の文を黙って上書きしない)。
// 「もう一度保存」は上書きしてよいかを確かめてから送る (やめる＝送らない／上書きして保存＝この端末の文で置き換える)
const OTHER = '一段落目（別の端末）\n\n二段落目\n\n三段落目';
async function conflictThenStop(page, b) {
    await openArticle(page, 'art1');
    b.otherDeviceSaves((a) => { if (a.id === 'art1') { a.blocks[0].markdown = OTHER; a.updatedAt = '2026-11-02T00:00:00.000Z'; } });
    await editTextAndSave(page, '一段落目（この端末）\n\n二段落目\n\n三段落目');
    await expect(status(page)).toContainText(CONFLICT, { timeout: 15000 });
    expect(b.saved()).toContain('一段落目（別の端末）');
}
for (const kind of ['github', 'hub']) {
    const label = kind === 'github' ? 'GitHub' : 'ハブ';
    for (const flag of ['artMerge', 'saveQueue']) {
        test(`${label}: 切り替え ${flag}='0' でぶつかって止めた後は、続けて入力して保存しても別の端末の文を上書きしない`, async ({ page }) => {
            test.setTimeout(90_000);
            const b = await boot(page, kind, { flags: { [flag]: '0' } });
            await conflictThenStop(page, b);
            await editTextAndSave(page, '一段落目（この端末・続けて入力）\n\n二段落目\n\n三段落目');
            await page.waitForTimeout(1500);
            expect(b.saved()).toContain('一段落目（別の端末）');
            expect(b.saved()).not.toContain('この端末');
            await expect(status(page)).toContainText(CONFLICT);
        });
    }

    test(`${label}: 切り替え artMerge='0' でぶつかって止めた後の「もう一度保存」は確認を出し、やめると送らず、上書きを選ぶとこの端末の文になる`, async ({ page }) => {
        test.setTimeout(90_000);
        const b = await boot(page, kind, { flags: { artMerge: '0' } });
        await conflictThenStop(page, b);
        const box = page.locator('.cfm-title', { hasText: '別の端末の変更を上書きします' });
        await page.locator('#art-save-retry').click();
        await expect(box).toBeVisible({ timeout: 15000 });
        await page.locator('.cfm-cancel').click();
        await expect(box).toBeHidden();
        await page.waitForTimeout(1500);
        expect(b.saved()).toContain('一段落目（別の端末）');
        expect(b.saved()).not.toContain('この端末');
        await page.locator('#art-save-retry').click();
        await expect(box).toBeVisible({ timeout: 15000 });
        await page.locator('.cfm-ok').click();
        await expect.poll(b.saved, { timeout: 15000 }).toContain('一段落目（この端末）');
        expect(b.saved()).not.toContain('一段落目（別の端末）');
        await expect(status(page)).not.toHaveClass(/is-error/);
    });
}

// 公開の途中で、別の端末の直しと同じ段落がぶつかった時: 公開を止めて知らせる (別の版も元の記事も公開しない)
test('ハブ: 公開を押した時の保存で別の端末の直しと同じ段落がぶつかったら、公開を止めて知らせる', async ({ page }) => {
    test.setTimeout(90_000);
    const b = await boot(page, 'hub');
    // 公開には本が1冊以上要る＝この記事に蔵書の見本の本を置いておく
    b.otherDeviceSaves((a) => { if (a.id === 'art1') a.blocks.push({ id: 'art1b2', type: 'book', asin: 'B000000001' }); });
    await openArticle(page, 'art1');
    b.otherDeviceSaves((a) => { if (a.id === 'art1') { a.blocks[0].markdown = '一段落目（別の端末）\n\n二段落目\n\n三段落目'; a.updatedAt = '2026-11-02T00:00:00.000Z'; } });
    const blocks = (await getArtDraft(page)).blocks;
    blocks[0].markdown = '一段落目（この端末）\n\n二段落目\n\n三段落目';
    await setArtDraftField(page, 'blocks', blocks);
    await flushArtSave(page);
    // 下の「記事の操作」の「push」から公開パネルを開いて公開する (390幅の編集中の入口)
    await page.locator('#art-mode-edit').click();
    await page.getByRole('toolbar', { name: '記事の操作' }).getByRole('button', { name: 'push' }).click();
    await expect(page.locator('#art-publish-modal')).toBeVisible();
    await page.locator('#art-pub-go').click();
    // 直前の保存で別の版ができた時点で止まる＝公開の前の確認 (運営のアフィリエイト ID) も出さない
    await expect(page.locator('#art-merge-notice')).toBeVisible({ timeout: 15000 });
    await expect(page.getByRole('button', { name: '同意してpush' })).toHaveCount(0);
    await expect(page.locator('#art-publish-modal')).toBeHidden();
    await page.waitForTimeout(1500);
    expect(b.st.publishes).toEqual([]);
    expect((b.savedArticle('art1') || {}).published || false).toBe(false);
    expect((JSON.parse(b.saved()).articles || []).filter((a) => a.published).map((a) => a.id)).toEqual([]);
    await expect(page.locator('#art-merge-notice')).toContainText('pushは止めました');
});

// 別の端末で消された記事を、この端末で直して保存した時: 直した方を残し (合わせの決まり)、そのことを知らせる
for (const kind of ['github', 'hub']) {
    const label = kind === 'github' ? 'GitHub' : 'ハブ';
    test(`${label}: 別の端末で消された記事をこの端末で直して保存すると、記事を残して知らせる`, async ({ page }) => {
        test.setTimeout(90_000);
        const b = await boot(page, kind);
        await openArticle(page, 'art1');
        b.otherDeviceRemoves('art1');
        expect(b.savedArticle('art1')).toBe(null);
        await editTextAndSave(page, '一段落目（消された後に直した）\n\n二段落目\n\n三段落目');
        await expect.poll(() => (b.savedArticle('art1') || {}).id || null, { timeout: 15000 }).toBe('art1');
        expect(b.saved()).toContain('消された後に直した');
        await expect(page.locator('#art-merge-notice')).toBeVisible({ timeout: 5000 });
        await expect(page.locator('#art-merge-notice')).toContainText('別の端末で削除されていました');
        await expect(page.locator('#art-merge-open-orig')).toBeHidden();
        // ［削除する］は今の削除の道 (確認の箱つき) を通り、記事の一覧へ戻る
        await page.locator('#art-merge-delete').click();
        await expect(page.locator('.cfm-title')).toHaveText('記事を削除');
        await page.locator('.cfm-ok').click();
        await expect(page.locator('#art-list-view')).toBeVisible({ timeout: 15000 });
        await expect.poll(() => b.savedArticle('art1'), { timeout: 15000 }).toBe(null);
        await expect(page.locator('#art-merge-notice')).toBeHidden();
    });

    // 開いている記事が、保存先の読み直しで手元から消えた時 (別の端末で削除された)。
    // 手元から消える読み直しを模擬で起こせるのはハブ (GitHub の模擬では、読み直しで手元の記事が消えない)
    if (kind !== 'hub') continue;
    test(`${label}: 開いている記事が読み直しで消えた後に直して保存すると、同じ記事を未公開で作り直して知らせる`, async ({ page }) => {
        test.setTimeout(90_000);
        const b = await boot(page, kind);
        await openArticle(page, 'art1');
        b.otherDeviceRemoves('art1');
        await page.evaluate(() => window.bookshelf.publishArticleStore.load());
        expect(await page.evaluate(() => !!window.bookshelf.publishArticleStore.get('art1'))).toBe(false);
        await editTextAndSave(page, '一段落目（読み直しの後に直した）\n\n二段落目\n\n三段落目');
        await expect.poll(() => (b.savedArticle('art1') || {}).id || null, { timeout: 15000 }).toBe('art1');
        expect((b.savedArticle('art1') || {}).published || false).toBe(false);
        expect(b.saved()).toContain('読み直しの後に直した');
        await expect(page.locator('#art-merge-notice')).toContainText('別の端末で削除されていました');
        await expect(page.locator('#art-save-status')).not.toContainText('接続を確認');
    });

    test(`${label}: 開いている記事が読み直しで消え、この端末に直しが無ければ、知らせて記事の一覧へ戻る`, async ({ page }) => {
        test.setTimeout(90_000);
        const b = await boot(page, kind);
        await openArticle(page, 'art1');
        b.otherDeviceRemoves('art1');
        await page.evaluate(() => window.bookshelf.publishArticleStore.load());
        await flushArtSave(page);
        await expect(page.locator('#art-list-view')).toBeVisible({ timeout: 15000 });
        await expect(page.locator('.toast', { hasText: 'この記事は別の端末で削除されました' })).toBeVisible();
        expect(await page.evaluate(() => localStorage.getItem('bookshelf_art_draft_art1'))).toBe(null);
        await page.waitForTimeout(1000);
        expect(b.savedArticle('art1')).toBe(null);
    });
}
