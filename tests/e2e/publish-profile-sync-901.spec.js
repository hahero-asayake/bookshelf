// イシュー#901: 公開の設定を開いている間に、別の端末の変更が保存先の読み直しで届いた時の名前・自己紹介の欄。
// 2つの端末 (browser.newContext() の A・B) が同じ模擬のハブ (gate-hub.js の state 1つ) を保存先として共有する。
// A の起動の読み直しの private/settings.json だけを止めて (門)、端末の控えのまま公開の設定を開かせ、門を放して届かせる
// (作りは publish-page-state-900.spec.js の ②' と同じ)。
// 決まり: 触っていない欄は届いた値に変わる／打っている途中の欄は消さず、欄のすぐ下に一言 (#pub-profile-bio-note)／
// 確定の時は欄ごとに「アプリが最後に入れた値・今の欄・保存先の今の値」で決める (変えていない欄は書かない・両方が変わったら打った方を書いて題の下で知らせる)。
import { test, expect, blockExternalForTest } from './helpers/test-base.js';
import { bootAppForTest } from './helpers/gate-setup.js';
import { createHubStateForTest, seedHubDataForTest, seedHubLoginForTest, mockHubForTest, waitForHubStartupForTest, waitForHubFileContainsForTest } from './helpers/gate-hub.js';

const SETTINGS = 'private/settings.json';
const BIO_A = 'Aの自己紹介901';
const BIO_B = 'Bの自己紹介901';
const NAME_B = 'Bの名前901';
const TYPED = '追記901';

test.use({ viewport: { width: 1280, height: 800 } });

// 端末を1台作る (ハブにログイン済み・保存先はハブ)
async function device(browser, hub, viewport = { width: 1280, height: 800 }) {
    const context = await browser.newContext({ viewport });
    await blockExternalForTest(context);   // browser.newContext() には fixture の遮断が掛からない (#637)
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', (err) => errors.push(String(err)));
    await seedHubLoginForTest(page, hub, { method: 'hub', library: false });
    await mockHubForTest(page, hub);
    await bootAppForTest(page);
    await waitForHubStartupForTest(page);
    return { context, page, errors };
}

async function openSettings(page) {
    await page.evaluate(() => window.bookshelf.openPublishSettingsModal());
    await expect(page.locator('#publish-settings-modal')).toHaveClass(/show/);
    await expect(page.locator('#pub-reflect-state')).toBeVisible();
}

const flush = (page) => page.evaluate(() => window.bookshelf.flushSync && window.bookshelf.flushSync());

async function saveBio(page, hub, text) {
    await page.fill('#pub-profile-bio', text);
    await page.locator('#pub-profile-bio').blur();
    await expect(page.locator('#pub-profile-saved')).toContainText('保存しました');
    await flush(page);
    await waitForHubFileContainsForTest(hub, SETTINGS, text);
}

async function saveName(page, hub, text) {
    await page.fill('#setting-public-name', text);
    await page.locator('#setting-public-name').blur();
    await flush(page);
    await waitForHubFileContainsForTest(hub, SETTINGS, text);
}

// 保存先の settings の今の名前と自己紹介
function stored(hub) {
    const entry = hub.files.get(SETTINGS);
    const s = entry ? JSON.parse(String(entry.content)) : {};
    return { name: s.publicDisplayName || '', bio: (s.publicProfile && s.publicProfile.bio) || '' };
}

// A で自己紹介を保存 → B (A の値を読んで起動) で名前と自己紹介を保存。A の端末の控えは BIO_A・名前なしのまま
async function setup(browser, viewportA) {
    const hub = createHubStateForTest();
    seedHubDataForTest(hub);
    // 見本の公開名義 (イシュー#904 で seedHubDataForTest が入れる) は外す＝A は名前なしから始める (この spec の前提)
    hub.files.delete(SETTINGS);
    const A = await device(browser, hub, viewportA);
    await openSettings(A.page);
    await saveBio(A.page, hub, BIO_A);
    const B = await device(browser, hub);
    await openSettings(B.page);
    await expect(B.page.locator('#pub-profile-bio')).toHaveValue(BIO_A);
    await saveName(B.page, hub, NAME_B);
    await saveBio(B.page, hub, BIO_B);
    return { hub, A, B };
}

// A の起動の読み直しの settings.json だけを止めて再読込し、端末の控えのまま公開の設定を開く。返す関数で門を放す
async function openGated(A) {
    // 開いたまま再読込すると、開き直しと重なる＝閉じてから再読込する
    await A.page.keyboard.press('Escape');
    await expect(A.page.locator('#publish-settings-modal')).not.toHaveClass(/show/);
    let release;
    const gate = new Promise((r) => { release = r; });
    await A.page.route('https://mockhub.test/**', async (route) => {
        const req = route.request();
        if (req.method() === 'GET' && decodeURIComponent(new URL(req.url()).pathname).includes(SETTINGS)) await gate;
        return route.fallback();
    });
    await A.page.reload();
    await A.page.waitForFunction(() => window.bookshelf && window.bookshelf.userData);
    await openSettings(A.page);
    // 門で止めている間は端末の控え (A の古い値) が出ている
    await expect(A.page.locator('#pub-profile-bio')).toHaveValue(BIO_A);
    await expect(A.page.locator('#setting-public-name')).toHaveValue('');
    return async () => {
        release();
        await waitForHubStartupForTest(A.page);
        // 届いたこと (userData) を確かめてから欄を見る
        await expect.poll(() => A.page.evaluate(() => (window.bookshelf.userData.settings || {}).publicDisplayName || '')).toBe(NAME_B);
    };
}

// 自己紹介の末尾に打つ (確定しない＝欄を離れない)
async function typeBio(page) {
    await page.locator('#pub-profile-bio').click({ timeout: 10_000 });
    await page.keyboard.press('ControlOrMeta+End');
    await page.keyboard.type(TYPED);
    await expect(page.locator('#pub-profile-bio')).toHaveValue(BIO_A + TYPED);
}

async function done({ A, B }) {
    expect([...A.errors, ...B.errors]).toEqual([]);
    await A.context.close(); await B.context.close();
}

test.describe('[今の道] 公開の設定を開いている間に届いた別の端末の変更と、名前・自己紹介の欄 (イシュー#901)', () => {
    test.setTimeout(150_000);

    test('① 触っていない欄は届いた値に変わる', async ({ browser }) => {
        const t = await setup(browser);
        const release = await openGated(t.A);
        await release();
        await expect(t.A.page.locator('#setting-public-name')).toHaveValue(NAME_B, { timeout: 15_000 });
        await expect(t.A.page.locator('#pub-profile-bio')).toHaveValue(BIO_B, { timeout: 15_000 });
        await expect(t.A.page.locator('#pub-profile-bio-note')).toBeHidden();
        await done(t);
    });

    test('② 打っている途中の欄は消えない (名前は届いた値・自己紹介のすぐ下に一言)', async ({ browser }) => {
        const t = await setup(browser);
        const release = await openGated(t.A);
        await typeBio(t.A.page);
        await release();
        await expect(t.A.page.locator('#setting-public-name')).toHaveValue(NAME_B, { timeout: 15_000 });
        await expect(t.A.page.locator('#pub-profile-bio')).toHaveValue(BIO_A + TYPED);
        await expect(t.A.page.locator('#pub-profile-bio')).toBeFocused();
        await expect(t.A.page.locator('#pub-profile-bio-note')).toBeVisible();
        await expect(t.A.page.locator('#pub-profile-bio-note')).toContainText('別の端末');
        await done(t);
    });

    test('②b 390幅: 欄が画面の下端にあっても、出した一言は下の固定の帯に隠れない (focus と打った値は動かない)', async ({ browser }) => {
        const t = await setup(browser, { width: 390, height: 664 });
        const release = await openGated(t.A);
        // 自己紹介の欄の下端を、下の固定の帯 (.pub-reflect-bar) のすぐ上まで送る＝欄の下の行は帯の後ろになる
        await t.A.page.evaluate(() => {
            const bio = document.getElementById('pub-profile-bio');
            bio.scrollIntoView({ block: 'end' });
            const bar = document.querySelector('#publish-settings-modal .pub-reflect-bar');
            let sc = bio.parentElement;
            while (sc && !(sc.scrollHeight > sc.clientHeight && /(auto|scroll)/.test(getComputedStyle(sc).overflowY))) sc = sc.parentElement;
            const gap = bio.getBoundingClientRect().bottom - (bar ? bar.getBoundingClientRect().top : window.innerHeight) + 4;
            if (sc && gap > 0) sc.scrollTop += gap;
        });
        await typeBio(t.A.page);
        await release();
        const note = t.A.page.locator('#pub-profile-bio-note');
        await expect(note).toBeVisible({ timeout: 15_000 });
        await expect(t.A.page.locator('#pub-profile-bio')).toHaveValue(BIO_A + TYPED);
        await expect(t.A.page.locator('#pub-profile-bio')).toBeFocused();
        // 一言の中心の点に在る要素が、一言そのもの (またはその中) であること
        await expect.poll(() => t.A.page.evaluate(() => {
            const n = document.getElementById('pub-profile-bio-note');
            const r = n.getBoundingClientRect();
            const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
            if (hit && (hit === n || n.contains(hit))) return 'note';
            return hit ? `${hit.tagName.toLowerCase()}#${hit.id}.${String(hit.className).split(' ').join('.')}` : 'null';
        }), { timeout: 5_000 }).toBe('note');
        await done(t);
    });

    test('③ 届いた後に打ち足して確定しても、新しい値が古い値で戻らない', async ({ browser }) => {
        const t = await setup(browser);
        const release = await openGated(t.A);
        await release();
        const bio = t.A.page.locator('#pub-profile-bio');
        await bio.click();
        await t.A.page.keyboard.press('ControlOrMeta+End');
        await t.A.page.keyboard.type(TYPED);
        await bio.blur();
        await flush(t.A.page);
        await waitForHubFileContainsForTest(t.hub, SETTINGS, TYPED);
        const s = stored(t.hub);
        expect(s.bio.startsWith(BIO_B), `保存先の自己紹介=${s.bio}`).toBe(true);
        expect(s.name).toBe(NAME_B);
        await done(t);
    });

    test('④ 競り合い: 打っている間に届いた自己紹介を、確定で打った文に置き換え、題の下で知らせる', async ({ browser }) => {
        const t = await setup(browser);
        const release = await openGated(t.A);
        await typeBio(t.A.page);
        await release();
        await t.A.page.locator('#pub-profile-bio').blur();
        await flush(t.A.page);
        await waitForHubFileContainsForTest(t.hub, SETTINGS, TYPED);
        const s = stored(t.hub);
        expect(s.bio).toBe(BIO_A + TYPED);
        expect(s.name).toBe(NAME_B);
        await expect(t.A.page.locator('#pub-profile-saved')).toContainText('置き換え');
        await done(t);
    });

    test('⑤ 打って消して元に戻した欄は、離れると届いた値になり、保存先は書き換わらない', async ({ browser }) => {
        const t = await setup(browser);
        const release = await openGated(t.A);
        await typeBio(t.A.page);
        await release();
        for (let i = 0; i < Array.from(TYPED).length; i++) await t.A.page.keyboard.press('Backspace');
        await expect(t.A.page.locator('#pub-profile-bio')).toHaveValue(BIO_A);
        await t.A.page.locator('#pub-profile-bio').blur();
        await flush(t.A.page);
        await expect(t.A.page.locator('#pub-profile-bio')).toHaveValue(BIO_B, { timeout: 15_000 });
        await expect(t.A.page.locator('#pub-profile-bio-note')).toBeHidden();
        expect(stored(t.hub)).toEqual({ name: NAME_B, bio: BIO_B });
        await done(t);
    });
});
