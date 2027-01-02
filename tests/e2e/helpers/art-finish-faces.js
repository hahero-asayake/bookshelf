// 「仕上げと送信」の面と、その上の1枚 (見た目・タグ・広告・送り先) を通しで見る spec の共通の前置き (イシュー#1210)。
// 保存先は模擬のハブか模擬の GitHub。アプリの保存・合わせ・送信の道はそのまま通す (adapter は差し替えない)。
// 打った物が残るかを見るので、記事の下書きを直に書き替えず、欄に打つ・押す・戻る・読み直す、で進める。
import { expect } from './test-base.js';
import { bootAppForTest } from './gate-setup.js';
import { HUB_BASE, createHubStateForTest, seedHubDataForTest, seedHubLoginForTest, mockHubForTest, waitForHubStartupForTest, failHubWritesForTest } from './gate-hub.js';
import { createMockGitHubForTest, seedGitHubDataForTest, seedGitHubLoginForTest, mockGitHubForTest, putGitHubFilesForTest, readGitHubFileForTest } from './gate-github.js';
import { getArtDraft } from './art-editor.js';

export const ART = 'private/publish/articles.json';
const T0 = '2026-11-01T00:00:00.000Z';
const LONG = '冬の海を歩いた日の記録。'.repeat(60);

export const art = (id, title, extra = {}) => ({
    id, slug: id, title, tags: [], status: 'draft', createdAt: T0, updatedAt: T0,
    blocks: [{ id: id + 't', type: 'text', markdown: 'はじめに' }, { id: id + 'b', type: 'book', asin: 'B000000001', show: { shortMemo: true, rating: true } }],
    theme: { layout: 'book-a-shelf-a', color: 'reads-white' }, ...extra,
});
/** 開く記事 artA (タグ「散歩」) と、タグの一覧に出る名前を持つ artB。 */
export const ARTICLES = () => [art('artA', '冬の散歩', { tags: ['散歩'] }), art('artB', '別の記事', { tags: ['冬の散歩道', '読書', '小説'] })];
/** 最初の画面に本が入らない長い文章の後に本が在る記事 (1冊目まで送る事を見る) */
export const longArticle = () => art('artA', '長い前書きの記事', { tags: ['散歩'], blocks: [{ id: 't', type: 'text', markdown: LONG }, { id: 'b', type: 'book', asin: 'B000000001', show: { shortMemo: true, rating: true } }, { id: 't2', type: 'text', markdown: LONG }] });

/** 画面のキーボードの代わり (本物は出ない): visualViewport を偽物に替えておき、kb() で縮める。アプリを開く前に呼ぶ。 */
export async function fakeKeyboard(page) {
    await page.addInitScript(() => {
        class FakeVisualViewport extends EventTarget {
            constructor() { super(); this.offsetTop = 0; this.offsetLeft = 0; this.pageTop = 0; this.scale = 1; this.shrink = 0; }
            get height() { return window.innerHeight - this.shrink; }
            get width() { return window.innerWidth; }
        }
        Object.defineProperty(window, 'visualViewport', { value: new FakeVisualViewport(), configurable: true });
    });
}
export const kb = (page, px) => page.evaluate((px) => { const vv = window.visualViewport; vv.shrink = px; vv.dispatchEvent(new Event('resize')); }, px);

/** 模擬の保存先で開く。返り値: { hub, gh, saved() = 保存先の記事の一覧, other(fn) = 別の端末が記事を書き替えて保存した }
 * @param {object} o storage 'hub'|'github'・target 'hub'|'github'・plan・tag (本人の ID)・articles・books (蔵書に足す本)・linked (GitHub を連携済みにする)・files */
export async function bootFaces(page, o = {}) {
    const { storage = 'hub', target = 'hub', plan = 'free', tag = '', articles = ARTICLES(), books = [], files = {}, keyboard = false } = o;
    if (keyboard) await fakeKeyboard(page);
    const hub = createHubStateForTest({ plan });
    seedHubDataForTest(hub, { exportDate: T0 }); // 読み直しで控えと照らす＝版の日付を入れておく
    const putHub = (p, v) => { hub.seq += 1; hub.files.set(p, { content: typeof v === 'string' ? v : JSON.stringify(v), etag: `"v${hub.seq}"` }); };
    const settings = { ...JSON.parse(hub.files.get('private/settings.json').content), ...(tag ? { affiliateId: tag } : {}), ackFreeAffiliate: true };
    let gh = null; let put = putHub; let read = (p) => hub.files.get(p).content;
    if (storage === 'github') {
        gh = createMockGitHubForTest();
        seedGitHubDataForTest(gh, { exportDate: T0 });
        put = (p, v) => putGitHubFilesForTest(gh, { [p]: JSON.stringify(v) });
        read = (p) => readGitHubFileForTest(gh, p);
    }
    put('private/settings.json', settings);
    if (books.length) {
        const lib = JSON.parse(read('private/library.json')); lib.books.push(...books); put('private/library.json', lib);
        const all = JSON.parse(read('private/bookshelves/all.json')); all.books.push(...books.map((b) => b.asin)); put('private/bookshelves/all.json', all);
    }
    for (const [p, v] of Object.entries(files)) put(p, v);
    put(ART, { articles });
    if (gh) {
        await seedGitHubLoginForTest(page, gh);
        await page.addInitScript(([h, t]) => {
            if (sessionStorage.getItem('faces-seeded')) return;
            sessionStorage.setItem('faces-seeded', '1');
            const c = JSON.parse(localStorage.getItem('bookshelf_sync'));
            localStorage.setItem('bookshelf_sync', JSON.stringify({ ...c, hub: h, publish: { target: t } }));
        }, [hubOf(hub), target]);
        await mockGitHubForTest(page, gh);
    } else await seedHubLoginForTest(page, hub, { method: 'hub', library: false, target });
    await mockHubForTest(page, hub);
    await bootAppForTest(page);
    await waitForHubStartupForTest(page);
    return {
        hub, gh, read, put,
        saved: () => JSON.parse(read(ART)).articles,
        savedSettings: () => JSON.parse(read('private/settings.json')),
        other: (fn) => { const cur = JSON.parse(read(ART)); cur.articles.forEach(fn); put(ART, cur); },
    };
}
const hubOf = (s) => ({ apiBase: HUB_BASE, key: s.key, uid: s.uid, siteId: s.siteId, email: s.email, plan: s.plan, username: s.username || null, publicBase: `${HUB_BASE}/public/${s.siteId}/` });

/** ログインしている人を替える (uid が null ならログアウト)。端末の接続の控えだけを替える＝読み直しは呼ぶ側 */
export async function switchUser(page, st, uid) {
    Object.assign(st.hub, uid ? { uid, siteId: `s-${uid}`, email: `${uid}@example.com` } : {});
    await page.evaluate(([h]) => {
        const c = JSON.parse(localStorage.getItem('bookshelf_sync'));
        if (h) c.hub = h; else delete c.hub;
        localStorage.setItem('bookshelf_sync', JSON.stringify(c));
    }, [uid ? hubOf(st.hub) : null]);
}

export async function openArticle(page, id = 'artA') {
    await page.evaluate((i) => { location.hash = '#/publish/' + i; }, id);
    await expect(page.locator('#art-edit-view')).toBeVisible({ timeout: 15000 });
    await expect.poll(async () => ((await getArtDraft(page)) || {}).id, { timeout: 15000 }).toBe(id);
    await expect(page.locator('#art-publish-header')).toBeVisible();
}
export async function reloadAndOpen(page, id = 'artA') {
    await page.reload();
    await page.waitForFunction(() => window.bookshelf && window.bookshelf.userData);
    await waitForHubStartupForTest(page);
    await page.waitForLoadState('networkidle'); // GitHub の模擬は、起動の後に記事の一覧を読む。その前に URL を替えると一覧のまま残る
    await openArticle(page, id);
}
export const face = (page) => page.locator('#art-publish-modal');
export async function openFace(page) {
    if (!(await face(page).isVisible())) await page.locator('#art-publish-header').click();
    await expect(face(page)).toBeVisible();
    await expect.poll(() => page.locator('#art-fin-frame').getAttribute('data-look')).not.toBeNull();
}
export const SHEETS = { look: '#art-look-sheet', tag: '#art-tag-sheet', ad: '#art-ad-sheet', target: '#art-target-sheet' };
const ROWS = { look: '#art-look-btn', tag: '#art-tag-row', ad: '#art-fin-ad-row', target: '#art-pub-target-change' };
export async function openSheet(page, kind) {
    await openFace(page);
    await page.locator(ROWS[kind]).click();
    await expect(page.locator(SHEETS[kind])).toBeVisible();
    return page.locator(SHEETS[kind]);
}
/** 面の右上の閉じる口 (名前「閉じる」のボタン) */
export const closeX = (page, sel) => page.locator(`${sel} .art-add-sheet-panel`).getByRole('button', { name: '閉じる', exact: true });
/** 面の外側を押す (右の欄・真ん中の小窓・下から出る1枚のどれでも、面に当たらない角を選ぶ) */
export async function pressOutside(page, sel) {
    const at = await page.evaluate((sel) => {
        const bd = document.querySelector(`${sel} .art-add-sheet-backdrop`);
        for (const [x, y] of [[20, 120], [innerWidth / 2, 70], [20, innerHeight / 2], [innerWidth - 20, 120]]) if (document.elementFromPoint(x, y) === bd) return [x, y];
        return null;
    }, sel);
    expect(at, '面の外側を押せる所が在る').not.toBeNull();
    await page.mouse.click(at[0], at[1]);
}
/** 設定の左上の「←」か、ブラウザの「戻る」で設定から戻る */
export async function leaveSettings(page, how = '←') {
    await expect(page.locator('#settings-modal')).toBeVisible();
    if (how === '←') await page.locator('#settings-back').click(); else await page.goBack();
    await expect(page.locator('#settings-modal')).toBeHidden();
}
/** ログインが切れて、画面の上に保存の失敗の帯が出た所にする (Plus の人が、正しい ID を打って保存に失敗する) */
export async function expireLogin(page, st) {
    await openSheet(page, 'target');
    failHubWritesForTest(st.hub, undefined, { status: 401 });
    await page.locator('#setting-affiliate-id').fill('mine-22');
    await page.locator('#setting-affiliate-id').press('Tab');
    await expect(page.locator('#app-status-bar [data-sync-failure="auth"]')).toBeVisible({ timeout: 20000 });
    await page.locator('#art-target-sheet-done').click();
    await expect(page.locator('#art-target-sheet')).toBeHidden();
}
/** 保存の失敗 (ログイン切れ) の帯の［設定へ移る］口。タグの面のように、面の中に設定への口が無い時に使う */
export async function toSettingsFromBar(page) {
    const btn = page.locator('#app-status-bar [data-status-action]:not([data-status-action="retry-sync"])').first();
    await expect(btn).toBeVisible({ timeout: 20000 });
    await btn.click();
    await expect(page.locator('#settings-modal')).toBeVisible();
}
/** 要素が赤い字 (--danger) か */
export const isRed = (loc) => loc.evaluate((el) => { const p = document.createElement('i'); p.style.color = 'var(--danger)'; el.after(p); const c = getComputedStyle(p).color; p.remove(); return getComputedStyle(el).color === c; });
export const rect = (loc) => loc.evaluate((el) => { const r = el.getBoundingClientRect(); return { top: r.top, bottom: r.bottom, left: r.left, right: r.right, width: r.width, height: r.height }; });
