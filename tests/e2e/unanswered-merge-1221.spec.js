// 別の端末の直しと合わさった保存が保存先に届いた後、返事を受け取る前にページを読み直しても、別の端末の直しも手元の直しも黙って消えない (イシュー#1221)。
// 保存先3つ × 読み直す前の手元の直し (なし・同じ欄・別の本)。フォルダは1ファイルずつ書くので、途中で切れた時も見る。
// 切れる所 × 手元の直しの全部の組は UNANSWERED_ALL=1。
import { test, expect } from './helpers/test-base.js';
import { waitForHubStartupForTest } from './helpers/gate-hub.js';
import { touchLocalFileForTest } from './helpers/gate-local.js';
import { waitForAppLoaded } from './helpers/app-misc.js';
import { ASIN, OTHER, ADDED, SPARE, SLOW, memoBox, openDetail, star, saved, pending, start, loseAnswer, changeElsewhere } from './helpers/late-edit-stores.js';

const ALL = !!process.env.UNANSWERED_ALL;
const FIRST = '元のひとこと';
const THEIRS = '別の端末のひとこと';
const MINE = '送った後に手元で打った字';
const REMOTE = '保存先の内容を読み込む';
const LOCAL = 'この端末の内容で保存先を上書き';
const SETTINGS = 'private/settings.json';
const box = (page) => page.locator('#sync-conflict-dialog');
const boxIds = (page) => page.locator('.conflict-dialog').evaluateAll((els) => els.map((el) => el.id));

/** 見る所だけを抜く: 同じ本のひとこと・別の端末が直した別の本・自分の★・自分が後から直した別の本 */
const look = (notes) => ({ 同じ本: notes[ASIN]?.memo, 相手の本: [notes[OTHER]?.memo || '', notes[OTHER]?.rating], 自分の星: notes[SPARE]?.rating, 後の本: notes[ADDED]?.memo || '' });
const now = async (page, store) => ({
    手元: look(await page.evaluate(() => window.bookshelf.userData.notes)),
    保存先: look((await saved(store)).notes),
    箱: await boxIds(page),
});
/** 送る物が無くなるか箱が出るまで待ち、少し後の姿を返す */
async function settled(page, store) {
    await expect.poll(async () => (await boxIds(page)).length > 0 || (await pending(page)) === null, SLOW).toBe(true);
    await page.waitForTimeout(1500);
    return now(page, store);
}
const both = (want) => ({ 手元: want, 保存先: want, 箱: [] });
const kept = (more = {}) => ({ 同じ本: THEIRS, 相手の本: ['別の端末の字', 1], 自分の星: 2, 後の本: '', ...more });

/** 手元で打ち、端末の控えに入るまで待つ (保存先へはまだ送れない) */
async function type(page, asin, text) {
    await openDetail(page, asin);
    await memoBox(page).fill(text);
    await expect.poll(() => page.evaluate((a) => JSON.parse(localStorage.getItem('virtualBookshelf_userData')).notes[a]?.memo, asin)).toBe(text);
}
const EDITS = {
    なし: async () => {},
    同じ欄: (page) => type(page, ASIN, MINE),
    別の本: (page) => type(page, ADDED, MINE),
};
async function reload(page) {
    await page.reload();
    await waitForHubStartupForTest(page);
    await waitForAppLoaded(page, { books: 5 });
}
/** ★を1つ変えた保存が保存先へ書かれ、返事が来ないまま、手元で edit をして読み直す所まで */
async function unanswered(page, kind, store, { file, edit = 'なし' } = {}) {
    const written = await loseAnswer(page, kind, file);
    await openDetail(page, SPARE);
    await star(page, 2);
    await written();
    await EDITS[edit](page);
    await reload(page);
}

test.use({ viewport: { width: 1280, height: 900 }, timezoneId: 'Asia/Tokyo' });
test.beforeEach(() => test.setTimeout(90_000));

const CASES = [['hub'], ['github'], ['local', 'sync-stamp.json'], ['local', 'notes.json'], ['local', 'library.json']];
for (const [kind, file] of CASES) {
    test.describe(`合わさった保存の返事の前に読み直す ${kind}${file ? ` (${file} の直後)` : ''}`, () => {
        test.skip(({ browserName }) => kind === 'local' && browserName !== 'chromium', 'この端末のフォルダは PC の Chrome/Edge だけ');
        const usual = !file || file === 'sync-stamp.json';
        for (const edit of Object.keys(EDITS)) {
            if (!ALL && !usual && edit !== 'なし') continue;
            test(`後の変更=${edit}`, async ({ page }) => {
                const store = await start(page, kind, {});
                await changeElsewhere(page, kind, store, { same: true });
                await unanswered(page, kind, store, { file, edit });
                const end = await settled(page, store);
                if (edit !== '同じ欄') { expect(end).toEqual(both(kept(edit === '別の本' ? { 後の本: MINE } : {}))); return; }
                // 両方が同じ欄を変えた: 手元は手元の字・保存先は相手の字のまま、今ある箱が出る。library.json の直後に切れた時は、自分の★はまだ保存先に無い
                expect(end).toEqual({ 手元: kept({ 同じ本: MINE }), 保存先: kept(file === 'library.json' ? { 自分の星: undefined } : {}), 箱: ['sync-conflict-dialog'] });
                await expect(box(page).locator('.cfm-place')).toContainText('「フィクスチャの本 2」のひとこと');
            });
        }
    });
}

for (const [name, want] of [[REMOTE, THEIRS], [LOCAL, MINE]]) {
    test(`同じ欄の箱で［${name}］を選ぶ: 選んだ字が両方に残り、ほかの本の直しと自分の★も残る`, async ({ page }) => {
        const store = await start(page, 'hub', {});
        await changeElsewhere(page, 'hub', store, { same: true });
        await unanswered(page, 'hub', store, { edit: '同じ欄' });
        await box(page).getByRole('button', { name }).click({ timeout: 15_000 });
        await expect.poll(() => now(page, store).catch(() => null), SLOW).toEqual(both(kept({ 同じ本: want })));
        expect(await settled(page, store)).toEqual(both(kept({ 同じ本: want })));
    });
}

test('続けて2回読み直す: 1回目の後に打った字が残り、箱は出ない', async ({ page }) => {
    const store = await start(page, 'hub', {});
    await changeElsewhere(page, 'hub', store, { same: true });
    await unanswered(page, 'hub', store);
    await openDetail(page, ASIN);
    await expect(memoBox(page)).toHaveValue(THEIRS);
    await type(page, ASIN, MINE);
    await reload(page);
    expect(await settled(page, store)).toEqual(both(kept({ 同じ本: MINE })));
});

// ===== 全端末で共通の設定。別の端末はファイルの書き換えで作る =====
test.describe('共通の設定', () => {
    test.skip(({ browserName }) => browserName !== 'chromium', 'この端末のフォルダは PC の Chrome/Edge だけ');
    const THEIR_NAME = '別の端末の名前';
    const MY_NAME = '手元の名前';
    const set = (page, id, v) => page.locator(id).evaluate((el, text) => { el.value = text; el.dispatchEvent(new Event('change', { bubbles: true })); }, v);
    const file = async (store) => JSON.parse(await store.text(SETTINGS));
    const names = async (page, store) => [await page.evaluate(() => window.bookshelf.userData.settings.ogpSiteName), (await file(store)).ogpSiteName];
    /** 別の端末がサイト名を変えた後、手元の別の項目の保存が届いて返事が来ないまま、name を入れて (在れば) 読み直す */
    async function run(page, name) {
        const store = await start(page, 'local', {});
        const s = await file(store);
        await touchLocalFileForTest(page, 'write', SETTINGS, JSON.stringify({ ...s, ogpSiteName: THEIR_NAME, _updatedAt: { ...s._updatedAt, ogpSiteName: Date.now() } }, null, 2), 'home-stores');
        const written = await loseAnswer(page, 'local');
        await set(page, '#setting-affiliate-id', 'mytag-22');
        await written();
        if (name) {
            await set(page, '#setting-ogp-site-name', name);
            await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('virtualBookshelf_userData')).settings.ogpSiteName)).toBe(name);
        }
        await reload(page);
        return store;
    }
    async function expectNames(page, store, want) {
        await expect.poll(() => names(page, store).catch(() => null), SLOW).toEqual([want, want]);
        await settled(page, store);
        expect([...await names(page, store), (await file(store)).affiliateId]).toEqual([want, want, 'mytag-22']);
        expect(await boxIds(page)).toEqual([]);
    }

    test('後から変えていない: 相手の項目と自分の項目が両方に残る', async ({ page }) => {
        const store = await run(page, null);
        await expectNames(page, store, THEIR_NAME);
    });
    for (const [pick, want] of [[REMOTE, THEIR_NAME], [LOCAL, MY_NAME]]) {
        test(`同じ項目を変えた: 箱が出て、［${pick}］で選んだ値が両方に残る`, async ({ page }) => {
            const store = await run(page, MY_NAME);
            await expect(box(page)).toBeVisible({ timeout: 15_000 });
            await expect(box(page).locator('.cfm-place')).toContainText('設定');
            expect(await names(page, store)).toEqual([MY_NAME, THEIR_NAME]);
            await box(page).getByRole('button', { name: pick }).click();
            await expectNames(page, store, want);
        });
    }
});

// ===== 前からの動きのまま =====
for (const kind of ['hub', 'github']) {
    test(`保存先に届く前に切れた ${kind}: 手元は残り、どちらを使うかの箱が出る`, async ({ page }) => {
        const store = await start(page, kind, {});
        await changeElsewhere(page, kind, store, { same: true });
        // ハブは1回目を断られてから合わせて送り直す。止めるのは、合わせた後の送信
        let sent = 0;
        await page.route(kind === 'hub' ? 'https://mockhub.test/data/batch**' : 'https://api.github.com/**/git/refs/**', async (route) => {
            if (['GET', 'OPTIONS'].includes(route.request().method())) return route.fallback();
            sent += 1;
            if (kind === 'hub' && sent === 1) return route.fallback();
            return new Promise(() => {});
        });
        await openDetail(page, SPARE);
        await star(page, 2);
        await expect.poll(() => sent, SLOW).toBe(kind === 'hub' ? 2 : 1);
        await page.unrouteAll({ behavior: 'ignoreErrors' });
        await store.mock(page);
        await page.reload();
        await waitForHubStartupForTest(page);
        await expect(page.locator('#load-conflict-dialog')).toBeVisible(SLOW);
        expect(await settled(page, store)).toEqual({
            手元: { 同じ本: FIRST, 相手の本: ['', 3], 自分の星: 2, 後の本: '' }, 保存先: kept({ 自分の星: undefined }), 箱: ['load-conflict-dialog'],
        });
    });
}

for (const [kind, file] of [['hub'], ['github'], ['local', 'notes.json']]) {
    test(`合わせていないふつうの保存の返事の前に読み直す ${kind}: 手元の字が残り、箱は出ない`, async ({ page, browserName }) => {
        test.skip(kind === 'local' && browserName !== 'chromium', 'この端末のフォルダは PC の Chrome/Edge だけ');
        const store = await start(page, kind, {});
        await unanswered(page, kind, store, { file, edit: '同じ欄' });
        expect(await settled(page, store)).toEqual(both({ 同じ本: MINE, 相手の本: ['', 3], 自分の星: 2, 後の本: '' }));
    });
}

for (const file of ['sync-stamp.json', 'notes.json']) {
    test(`フォルダで相手が版の印も変えていた (${file} の直後に切れた)`, async ({ page, browserName }) => {
        test.skip(browserName !== 'chromium', 'この端末のフォルダは PC の Chrome/Edge だけ');
        const store = await start(page, 'local', {});
        await changeElsewhere(page, 'local', store, { same: true });
        await touchLocalFileForTest(page, 'write', 'private/sync-stamp.json', JSON.stringify({ stamp: '2027-01-02T00:00:00.000Z-other' }, null, 2), 'home-stores');
        const written = await loseAnswer(page, 'local', file);
        await openDetail(page, SPARE);
        await star(page, 2);
        await written();
        await page.reload();
        await waitForHubStartupForTest(page);
        const end = await settled(page, store);
        // 自分の印まで書けていれば、合わせた続きができる。印の前に切れた時は、相手の版と見分けられないので、どちらを使うかを聞く
        if (file === 'sync-stamp.json') expect(end).toEqual(both(kept()));
        else expect(end).toEqual({ 手元: { 同じ本: FIRST, 相手の本: ['', 3], 自分の星: 2, 後の本: '' }, 保存先: kept(), 箱: ['load-conflict-dialog'] });
    });
}
