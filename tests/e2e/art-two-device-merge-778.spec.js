// イシュー#778（案C）: 2台で同じ記事がぶつかっても保存を止めず、両方の書いた分を残す（記事ごとの3方向の合わせ）。
// 1台目（この端末）はアプリの画面＝エディタの保存の経路（_artFlushSave → store.applyEdit → 送信 → 409/412 → 読む → 合わせる → 送り直す）を通す。
// 2台目（別の端末）は同じ保存先の模擬へ先に書き込む＝「別の端末が保存した」状態を作る（GitHub は木へ commit・ハブは ETag を進める）。
// 合否：保存先の private/publish/articles.json に両方の文が在る／再読込した画面（store とキャンバス）にも在る／保存の失敗の表示が出ない。
// 切り替え bookshelf.flag.artMerge='0' は前の形（止まって「他の場所で更新されています」）。iPhone 13 の画面（webkit は config の webkit project）。
import { test, expect } from './helpers/test-base.js';
import { devices } from '@playwright/test';
import { bootAppForTest } from './helpers/gate-setup.js';
import { waitForHubStartupForTest, createHubStateForTest, seedHubDataForTest, seedHubLoginForTest, mockHubForTest } from './helpers/gate-hub.js';
import { createMockGitHubForTest, seedGitHubDataForTest, seedGitHubLoginForTest, mockGitHubForTest } from './helpers/gate-github.js';
import { prepareOtherDeviceForTest, closeOtherDeviceForTest } from './helpers/gate-device.js';
import { getArtDraft, setArtDraftField, flushArtSaveAndRemote } from './helpers/art-editor.js';

const { defaultBrowserType: _b, ...iphone } = devices['iPhone 13'];
test.use(iphone);

const ART = 'private/publish/articles.json';
const CONFLICT = '他の場所で更新されています';
const T0 = '2026-11-01T00:00:00.000Z';
const art = (id, title, md) => ({ id, slug: id, title, blocks: [{ id: id + 'b1', type: 'text', markdown: md }], status: 'draft', createdAt: T0, updatedAt: T0 });
const SEED = { articles: [art('art1', '記事778', '一段落目\n\n二段落目\n\n三段落目'), art('art2', '別の記事778', '別の記事の文')] };

function ghCommit(state, path, content) {
    const next = (p) => { state.seq += 1; return `${p}${String(state.seq).padStart(39, '0')}`; };
    const map = new Map(state.trees.get(state.commits.get(state.head).tree));
    const b = next('b'); state.blobs.set(b, content); map.set(path, b);
    const t = next('t'); state.trees.set(t, map);
    const c = next('c'); state.commits.set(c, { tree: t, parents: [state.head] });
    state.head = c;
}
const ghCur = (state, path) => state.trees.get(state.commits.get(state.head).tree).get(path) || null;

// 保存先（GitHub の模擬・ハブの模擬）を同じ口で読む・書く。flags は bookshelf.flag.* を起動前に置く
async function boot(page, kind, { flags = {} } = {}) {
    const st = { abortPuts: false };
    let read; let write; let store;
    if (kind === 'github') {
        const gh = createMockGitHubForTest();
        seedGitHubDataForTest(gh);
        ghCommit(gh, ART, JSON.stringify(SEED));
        store = gh;
        await seedGitHubLoginForTest(page, gh);
        await mockGitHubForTest(page, gh);
        await page.route(`https://api.github.com/repos/${gh.owner}/${gh.repo}/contents/private/publish/articles.json*`, async (route) => {
            if (route.request().method() === 'PUT' && st.abortPuts) return route.abort('internetdisconnected');
            return route.fallback();
        });
        read = () => { const s = ghCur(gh, ART); return s ? gh.blobs.get(s) : ''; };
        write = (json) => ghCommit(gh, ART, JSON.stringify(json));
    } else {
        const hub = createHubStateForTest();
        seedHubDataForTest(hub);
        hub.seq += 1; hub.files.set(ART, { content: JSON.stringify(SEED), etag: `"v${hub.seq}"` });
        store = hub;
        await seedHubLoginForTest(page, hub, { method: 'hub' });
        await mockHubForTest(page, hub);
        read = () => (hub.files.has(ART) ? hub.files.get(ART).content : '');
        write = (json) => { hub.seq += 1; hub.files.set(ART, { content: JSON.stringify(json), etag: `"v${hub.seq}"` }); };
    }
    if (Object.keys(flags).length) {
        await page.addInitScript((f) => { for (const [k, v] of Object.entries(f)) localStorage.setItem('bookshelf.flag.' + k, v); }, flags);
    }
    await bootAppForTest(page);
    await waitForHubStartupForTest(page);
    // 別の端末が同じ記事を書き換えて保存した（保存先の今の中身を読み、fn で直して書く）
    const otherDeviceSaves = (fn) => {
        const cur = JSON.parse(read());
        for (const a of cur.articles) fn(a);
        write(cur);
    };
    return { st, store, saved: read, savedJSON: () => JSON.parse(read()), otherDeviceSaves };
}

async function openArticle(page, id) {
    await page.evaluate((id) => { location.hash = '#/publish/' + id; }, id);
    await expect(page.locator('#art-edit-view')).toBeVisible({ timeout: 15000 });
    await expect.poll(async () => ((await getArtDraft(page)) || {}).id, { timeout: 15000 }).toBe(id);
    await page.waitForTimeout(500);
}

// この端末のエディタで文章ブロックを書き換えて保存する（エディタの保存の経路・保存先へ今すぐ送る）
async function editTextAndSave(page, md) {
    const blocks = (await getArtDraft(page)).blocks;
    blocks[0].markdown = md;
    await setArtDraftField(page, 'blocks', blocks);
    await flushArtSaveAndRemote(page);
}

const canvasText = (page) => page.evaluate(() => { const f = document.getElementById('art-canvas-frame'); return f && f.contentDocument ? f.contentDocument.body.innerText : ''; });

async function expectNoSaveError(page) {
    await expect(page.locator('#art-save-status')).not.toHaveClass(/is-error/);
    await expect(page.locator('body')).not.toContainText(CONFLICT);
    await expect(page.locator('.toast-message', { hasText: '保存できませんでした' })).toHaveCount(0);
}

// 再読込した画面（この端末）にも在る
async function reloadAndExpect(page, id, texts) {
    await page.reload();
    await waitForHubStartupForTest(page);
    await openArticle(page, id);
    for (const t of texts) await expect.poll(() => canvasText(page), { timeout: 15000 }).toContain(t);
}

for (const kind of ['github', 'hub']) {
    const label = kind === 'github' ? 'GitHub' : 'ハブ';
    const only = kind === 'hub'; // ハブは③④の2本だけ

    if (!only) test(`#778 ${label} ①: 同じ記事を別々に書く（この端末は題・別の端末は文章ブロックを足す）→ 止まらず1本の記事に両方`, async ({ page }) => {
        test.setTimeout(120_000);
        const b = await boot(page, kind);
        await openArticle(page, 'art1');
        b.otherDeviceSaves((a) => { if (a.id === 'art1') { a.blocks.push({ id: 'artBb2', type: 'text', markdown: '別の端末が足した文778' }); a.updatedAt = '2026-11-02T00:00:00.000Z'; } });
        await page.locator('#art-title').fill('この端末の題778');
        await flushArtSaveAndRemote(page);
        await expect.poll(b.saved, { timeout: 15000 }).toContain('この端末の題778');
        const a1 = b.savedJSON().articles.filter((a) => a.id === 'art1');
        expect(a1).toHaveLength(1);
        expect(a1[0].title).toBe('この端末の題778');
        expect(JSON.stringify(a1[0].blocks)).toContain('別の端末が足した文778');
        expect(b.savedJSON().articles.some((a) => a.mergeNote)).toBe(false);
        await expectNoSaveError(page);
        await reloadAndExpect(page, 'art1', ['この端末の題778', '別の端末が足した文778']);
    });

    if (!only) test(`#778 ${label} ②: 機内モードで書く→別の端末が別の段落を保存→通信が戻って「もう一度保存」→ 両方の文が保存先に在る`, async ({ page }) => {
        test.setTimeout(120_000);
        const b = await boot(page, kind);
        await openArticle(page, 'art1');
        b.st.abortPuts = true;
        await editTextAndSave(page, '一段落目（機内A）\n\n二段落目\n\n三段落目');
        await expect(page.locator('#art-save-status')).toHaveText('保存できませんでした', { timeout: 15000 });
        b.otherDeviceSaves((a) => { if (a.id === 'art1') { a.blocks[0].markdown = '一段落目\n\n二段落目\n\n三段落目（別B）'; a.updatedAt = '2026-11-02T00:00:00.000Z'; } });
        b.st.abortPuts = false;
        await page.locator('#art-save-retry').click();
        await expect.poll(b.saved, { timeout: 15000 }).toContain('一段落目（機内A）');
        const a1 = b.savedJSON().articles.filter((a) => a.id === 'art1');
        expect(a1).toHaveLength(1);
        expect(a1[0].blocks[0].markdown).toBe('一段落目（機内A）\n\n二段落目\n\n三段落目（別B）');
        await expectNoSaveError(page);
        await reloadAndExpect(page, 'art1', ['一段落目（機内A）', '三段落目（別B）']);
    });

    test(`#778 ${label} ③: 同じ段落を両方で直す → 止まらず、この端末の文は別の版として残り、知らせが上部バーと重ならない（390px）`, async ({ page }) => {
        test.setTimeout(120_000);
        const b = await boot(page, kind);
        await openArticle(page, 'art1');
        b.otherDeviceSaves((a) => { if (a.id === 'art1') { a.blocks[0].markdown = '一段落目（別B）\n\n二段落目\n\n三段落目'; a.updatedAt = '2026-11-02T00:00:00.000Z'; } });
        await editTextAndSave(page, '一段落目（この端末A）\n\n二段落目\n\n三段落目');
        await expect.poll(b.saved, { timeout: 15000 }).toContain('一段落目（この端末A）');
        const arts = b.savedJSON().articles;
        const orig = arts.find((a) => a.id === 'art1');
        const copy = arts.find((a) => a.mergeNote && a.mergeNote.role === 'copy');
        expect(orig.blocks[0].markdown).toContain('一段落目（別B）');
        expect(copy).toBeTruthy();
        expect(copy.mergeNote.pair).toBe('art1');
        expect(orig.mergeNote).toMatchObject({ role: 'kept', pair: copy.id });
        expect(copy.title).toMatch(/^記事778（別の版 \d{1,2}\/\d{1,2} \d{1,2}:\d{2}）$/);
        expect(copy.blocks[0].markdown).toContain('一段落目（この端末A）');
        expect(copy.publicId == null).toBe(true);
        // エディタは別の版へ移る（URL も）・知らせは閉じるまで出たまま
        await expect.poll(() => page.evaluate(() => location.hash)).toBe('#/publish/' + copy.id);
        const notice = page.locator('#art-merge-notice');
        await expect(notice).toBeVisible();
        await expect(notice).toContainText('別の端末でも、同じ段落が直されていました');
        await expect(notice).toContainText(`別の記事「${copy.title}」として残しました`);
        // 開いている記事（上部バーの題・本文の見出し）は別の版の題
        await expect(page.locator('#art-title')).toHaveValue(copy.title);
        await expect.poll(() => canvasText(page)).toContain('（別の版 ');
        const g = await page.evaluate(() => {
            const r = (q) => { const b = document.querySelector(q).getBoundingClientRect(); return { t: b.top, b: b.bottom, l: b.left, r: b.right }; };
            return { vw: window.innerWidth, notice: r('#art-merge-notice'), hd: r('.art-hd'), back: r('#art-back'), more: r('#art-more-btn') };
        });
        expect(g.vw).toBe(390);
        expect(g.notice.t).toBeGreaterThanOrEqual(g.hd.b - 0.5);
        expect(g.notice.t).toBeGreaterThanOrEqual(g.back.b - 0.5);
        expect(g.notice.t).toBeGreaterThanOrEqual(g.more.b - 0.5);
        expect(g.notice.r).toBeLessThanOrEqual(390.5);
        await expectNoSaveError(page);
        await page.waitForTimeout(1000);
        // 次の保存で別の版は増えない
        expect(b.savedJSON().articles.filter((a) => a.mergeNote && a.mergeNote.role === 'copy')).toHaveLength(1);
        await reloadAndExpect(page, 'art1', ['一段落目（別B）']);
        await openArticle(page, copy.id);
        await expect.poll(() => canvasText(page), { timeout: 15000 }).toContain('一段落目（この端末A）');
    });

    test(`#778 ${label} ④: 別の段落を直す → 1本の記事に両方・小さな知らせだけ`, async ({ page }) => {
        test.setTimeout(120_000);
        const b = await boot(page, kind);
        await openArticle(page, 'art1');
        b.otherDeviceSaves((a) => { if (a.id === 'art1') { a.blocks[0].markdown = '一段落目\n\n二段落目\n\n三段落目（別B）'; a.updatedAt = '2026-11-02T00:00:00.000Z'; } });
        await editTextAndSave(page, '一段落目（この端末A）\n\n二段落目\n\n三段落目');
        await expect.poll(b.saved, { timeout: 15000 }).toContain('一段落目（この端末A）');
        const arts = b.savedJSON().articles;
        expect(arts.filter((a) => a.id === 'art1')).toHaveLength(1);
        expect(arts.find((a) => a.id === 'art1').blocks[0].markdown).toBe('一段落目（この端末A）\n\n二段落目\n\n三段落目（別B）');
        expect(arts.some((a) => a.mergeNote)).toBe(false);
        await expect(page.locator('.toast-message', { hasText: '別の端末の直しも取り込みました' })).toBeVisible({ timeout: 10000 });
        await expect(page.locator('#art-merge-notice')).toBeHidden();
        await expectNoSaveError(page);
        // エディタ（入力中でない）も相手の段落へ揃う
        await expect.poll(() => canvasText(page), { timeout: 15000 }).toContain('三段落目（別B）');
        await reloadAndExpect(page, 'art1', ['一段落目（この端末A）', '三段落目（別B）']);
    });

    if (!only) test(`#778 ${label} ⑤: 別の記事を別々に直す → 何も出ずに両方`, async ({ page }) => {
        test.setTimeout(120_000);
        const b = await boot(page, kind);
        await openArticle(page, 'art1');
        b.otherDeviceSaves((a) => { if (a.id === 'art2') { a.blocks[0].markdown = '別の記事の文（別B）'; a.updatedAt = '2026-11-02T00:00:00.000Z'; } });
        await editTextAndSave(page, '一段落目（この端末A）\n\n二段落目\n\n三段落目');
        await expect.poll(b.saved, { timeout: 15000 }).toContain('一段落目（この端末A）');
        const arts = b.savedJSON().articles;
        expect(arts.find((a) => a.id === 'art2').blocks[0].markdown).toBe('別の記事の文（別B）');
        expect(arts).toHaveLength(2);
        await page.waitForTimeout(800);
        await expect(page.locator('#art-merge-notice')).toBeHidden();
        await expect(page.locator('.toast-message', { hasText: '別の端末の直しも取り込みました' })).toHaveCount(0);
        await expectNoSaveError(page);
        await reloadAndExpect(page, 'art2', ['別の記事の文（別B）']);
    });

    if (!only) test(`#778 ${label} ⑥: 合わせた後にもう1文字打って保存 → 相手の文が残る`, async ({ page }) => {
        test.setTimeout(120_000);
        const b = await boot(page, kind);
        await openArticle(page, 'art1');
        b.otherDeviceSaves((a) => { if (a.id === 'art1') { a.blocks[0].markdown = '一段落目\n\n二段落目\n\n三段落目（別B）'; a.updatedAt = '2026-11-02T00:00:00.000Z'; } });
        await editTextAndSave(page, '一段落目（この端末A）\n\n二段落目\n\n三段落目');
        await expect.poll(b.saved, { timeout: 15000 }).toContain('三段落目（別B）');
        // 今のエディタの文（入力中でなければ相手の段落へ揃い直している）の1段落目の末尾にもう1文字打って保存する
        const cur = (await getArtDraft(page)).blocks[0].markdown;
        await editTextAndSave(page, cur.replace('一段落目（この端末A）', '一段落目（この端末A）。'));
        await expect.poll(b.saved, { timeout: 15000 }).toContain('一段落目（この端末A）。');
        expect(b.savedJSON().articles.find((a) => a.id === 'art1').blocks[0].markdown).toBe('一段落目（この端末A）。\n\n二段落目\n\n三段落目（別B）');
        await expectNoSaveError(page);
        await reloadAndExpect(page, 'art1', ['一段落目（この端末A）。', '三段落目（別B）']);
    });

    if (!only) test(`#778 ${label} ⑦: artMerge='0' では前の形（止まって「他の場所で更新されています」）`, async ({ page }) => {
        test.setTimeout(120_000);
        const b = await boot(page, kind, { flags: { artMerge: '0' } });
        await openArticle(page, 'art1');
        b.otherDeviceSaves((a) => { if (a.id === 'art1') { a.blocks[0].markdown = '一段落目\n\n二段落目\n\n三段落目（別B）'; a.updatedAt = '2026-11-02T00:00:00.000Z'; } });
        await editTextAndSave(page, '一段落目（この端末A）\n\n二段落目\n\n三段落目');
        await expect(page.locator('#art-save-status')).toContainText(CONFLICT, { timeout: 15000 });
        expect(b.saved()).not.toContain('一段落目（この端末A）');
        await expect(page.locator('#art-merge-notice')).toBeHidden();
    });
}

// 別の端末を本当に2つ目のブラウザ（localStorage・IndexedDB を共有しないコンテキスト）で開き、その端末のエディタで保存する
for (const kind of ['github', 'hub']) {
    const label = kind === 'github' ? 'GitHub' : 'ハブ';
    test(`#778 ${label} 2台目のブラウザ: 2台とも同じ記事を開いて書く（別の段落と同じ段落）→ どちらの画面にも両方の文が在る`, async ({ page }) => {
        test.setTimeout(150_000);
        const b = await boot(page, kind);
        await openArticle(page, 'art1');
        const other = await prepareOtherDeviceForTest(page, b.store);
        try {
            await other.goto('index.html');
            await waitForHubStartupForTest(other);
            await openArticle(other, 'art1');
            // 別の端末：1段落目と3段落目を直して保存
            await editTextAndSave(other, '一段落目（別B）\n\n二段落目\n\n三段落目（別B）');
            await expect.poll(b.saved, { timeout: 15000 }).toContain('三段落目（別B）');
            // この端末：1段落目（同じ段落）と2段落目を直して保存
            await editTextAndSave(page, '一段落目（この端末A）\n\n二段落目（この端末A）\n\n三段落目');
            await expect.poll(b.saved, { timeout: 15000 }).toContain('一段落目（この端末A）');
            const arts = b.savedJSON().articles;
            const orig = arts.find((a) => a.id === 'art1');
            const copy = arts.find((a) => a.mergeNote && a.mergeNote.role === 'copy');
            expect(orig.blocks[0].markdown).toBe('一段落目（別B）\n\n二段落目（この端末A）\n\n三段落目（別B）');
            expect(copy.blocks[0].markdown).toBe('一段落目（この端末A）\n\n二段落目（この端末A）\n\n三段落目（別B）');
            await expect(page.locator('#art-merge-notice')).toBeVisible();
            await expectNoSaveError(page);
            await expectNoSaveError(other);
            // 再読込した2台の画面にも在る（この端末は別の版と元の記事・別の端末は両方の記事）
            await reloadAndExpect(page, copy.id, ['一段落目（この端末A）', '二段落目（この端末A）', '三段落目（別B）']);
            await openArticle(page, 'art1');
            await expect.poll(() => canvasText(page), { timeout: 15000 }).toContain('一段落目（別B）');
            await reloadAndExpect(other, 'art1', ['一段落目（別B）', '二段落目（この端末A）', '三段落目（別B）']);
            await openArticle(other, copy.id);
            await expect.poll(() => canvasText(other), { timeout: 15000 }).toContain('一段落目（この端末A）');
        } finally {
            await closeOtherDeviceForTest(other);
        }
    });
}

// 端末の下書きの base（step1 0-2 の③）：別の版へ移った時、端末の下書きは移る前のエディタの文（相手の段落を知らない形）で書かれる。
// 下書きは「どの中身の上に書いたか」(base) を持ち、再読込の復元は時刻で決めず base・下書き・store の記事の3方向で合わせる
// ＝別の版から相手の段落が消えない（base が無かった時は、負荷で順が変わると消える揺れる赤だった）。
for (const kind of ['github']) {
    test(`#778 ${kind} 別の版へ移った後に再読込して別の版を開いても、相手の段落が残る（端末の下書きの base）`, async ({ page }) => {
        test.setTimeout(120_000);
        const b = await boot(page, kind);
        await openArticle(page, 'art1');
        b.otherDeviceSaves((a) => { if (a.id === 'art1') { a.blocks[0].markdown = '一段落目（別B）\n\n二段落目\n\n三段落目（別B）'; a.updatedAt = '2026-11-02T00:00:00.000Z'; } });
        await editTextAndSave(page, '一段落目（この端末A）\n\n二段落目\n\n三段落目');
        await expect.poll(b.saved, { timeout: 15000 }).toContain('一段落目（この端末A）');
        const copy = b.savedJSON().articles.find((a) => a.mergeNote && a.mergeNote.role === 'copy');
        expect(copy.blocks[0].markdown).toContain('三段落目（別B）');
        // 端末の下書き（移る前のエディタの文＝相手の段落を知らない形）が残っていて、保存先より新しい時刻を持つ場面に揃える
        // （揃えないと、届いた後に下書きが消えるか時刻の前後で揺れる）。時刻で決める復元ならここで相手の段落が消える
        const key = 'bookshelf_art_draft_' + copy.id;
        await expect.poll(() => page.evaluate((k) => !!localStorage.getItem(k), key), { timeout: 15000 }).toBe(true);
        await page.evaluate((k) => { const d = JSON.parse(localStorage.getItem(k)); d.updatedAt = Date.now() + 3600_000; delete d.newUnsent; localStorage.setItem(k, JSON.stringify(d)); }, key);
        await reloadAndExpect(page, copy.id, ['一段落目（この端末A）', '三段落目（別B）']);
    });
}

// イシュー#780: 端末の下書きの base は「保存先に届いた中身」。届かなかった直しを再読込の後に戻す時、base に届いていない直しが
// 入っていると「この端末は何も変えていない」と読まれ、別の端末の文だけが残って自分の直しが消えた (R8 の退行)。
for (const kind of ['github']) {
    test(`#780 ${kind} 届かなかった直しを再読込の後に戻しても、別の端末の直しが残る`, async ({ page }) => {
        test.setTimeout(120_000);
        const b = await boot(page, kind);
        await openArticle(page, 'art1');
        b.st.abortPuts = true;
        await editTextAndSave(page, '一段落目（届かずA）\n\n二段落目\n\n三段落目');
        await expect(page.locator('#art-save-status')).toHaveText('保存できませんでした', { timeout: 15000 });
        b.otherDeviceSaves((a) => { if (a.id === 'art1') { a.blocks[0].markdown = '一段落目\n\n二段落目\n\n三段落目（別B）'; a.updatedAt = '2026-11-02T00:00:00.000Z'; } });
        b.st.abortPuts = false;
        await reloadAndExpect(page, 'art1', ['一段落目（届かずA）', '三段落目（別B）']);
        await expect.poll(b.saved, { timeout: 15000 }).toContain('一段落目（届かずA）');
        expect(b.saved()).toContain('三段落目（別B）');
        await page.locator('#art-title').fill('記事7801');
        await flushArtSaveAndRemote(page);
        await expect.poll(b.saved, { timeout: 15000 }).toContain('記事7801');
        const a1 = b.savedJSON().articles.filter((a) => a.id === 'art1');
        expect(a1).toHaveLength(1);
        expect(a1[0].blocks[0].markdown).toBe('一段落目（届かずA）\n\n二段落目\n\n三段落目（別B）');
        await expectNoSaveError(page);
    });
}
