// 別の人が使っていた端末でログインした時の、端末に残る控え (記事の下書き・拡張が端末に置く本文・まだ届いていない削除)。イシュー#1166
// 前の人の物は、消さず・渡さない: 別の Asayake アカウントに決まる時に前の保存先ごとの控えへ移し、同じ保存先に決まった時に戻す。
// 断った時・同じ人・印の無い人では、1つも動かさない。
import { test, expect } from './helpers/test-base.js';
import { MARK, asinOf, closeSettings, prepare, login, logout, applyHub, box, star, ratingIn, settle, destination, toastsOf, filesOf, writesOf, switchAccount, fillAccount } from './helpers/login-destination.js';
import { writePinnedMemo } from './helpers/pinned-memo.js';
import { docExamplePlugins } from './helpers/plugin-dev-doc.js';

test.setTimeout(150_000);
test.use({ actionTimeout: 30_000 });
const WAIT = { timeout: 30_000 };
const SHELF = 'bookshelf_shelved_v1:';
const DRAFT = 'bookshelf_art_draft_aaaaaaaa01';
const MEMO = 'bookshelf_pinnedMemo_v1';
const MEMO_BASE = 'bookshelf_pinnedMemo_sync_v1';
const DELETES = 'virtualBookshelf_pendingShelfDeletes';
const FILE = { memo: 'plugins/widget-pack/data/pinned-memo.json', articles: 'private/publish/articles.json' };
const ORPHAN_MEMO = 'private/books/B0ORPHAN01__old.md';

const draftOf = (t) => JSON.stringify({ id: 'aaaaaaaa01', updatedAt: 1790000000000, newUnsent: true, base: null, draft: { title: `${t}-DRAFT`, tags: [], blocks: [{ type: 'text', text: `${t}-DRAFT の本文` }], theme: 'asayake', sourceShelfId: null, adTag: null } });
/** 前の人の控え。切り替えだけの値 (シリーズの切り替え) は端末の好みなので、動かない事も見る */
const controls = (t) => ({
    [DRAFT]: draftOf(t), [MEMO]: `${t}-MEMO`, [MEMO_BASE]: JSON.stringify({ v: 1, base: `${t}-MEMO の前` }),
    [DELETES]: JSON.stringify(['own-b', { kind: 'memo-delete', path: `private/books/${asinOf('B', 1)}__note.md` }, { kind: 'memo-delete', path: ORPHAN_MEMO }])
});
/** 読書ノートの、届いていない書きかけ (鍵と中身に、書いた時の保存先の印が入っている) */
const noteDraft = (who, asin, dest) => ({ [`bookshelf_memo_draft_${asin}@${dest}`]: JSON.stringify({ asin, title: `${who}の本`, dest, updatedAt: 1790000000000, body: `${who}-NOTE`, base: null, baseKind: 'delivered', wasNew: true }) });
const LIKES = { 'plugin-series-grouping:on': '0', bookshelf_art_list_sort: 'title' };
const putKeys = (page, map) => page.evaluate((m) => Object.entries(m).forEach(([k, v]) => localStorage.setItem(k, v)), map);
const keysOf = (page) => page.evaluate(() => Object.fromEntries(Object.keys(localStorage).sort().map((k) => [k, localStorage.getItem(k)])));
const shelfOf = async (page, mark) => JSON.parse((await keysOf(page))[SHELF + mark] || 'null');
/** アカウントの全部のファイルの中で、字 t が入っている所 */
const placesOf = (hub, t) => filesOf(hub).filter(([, c]) => String(c).includes(t)).map(([p]) => p);
const text = (hub, path) => (hub.files.get(path) || {}).content || '';

/** アカウントの読書ノートの中身と、本棚のファイルに並ぶ本 (ふだんの保存で書き直される形の違いは見ない) */
const ownFiles = (hub) => filesOf(hub).filter(([p]) => p.startsWith('private/books/') || p === 'private/bookshelves/own-b.json').map(([p, c]) => [p, p.endsWith('.json') ? JSON.parse(c).books : c]);

/** ホームと記事の一覧を開く (拡張の突き合わせと、下書きの拾い直しが動く所) */
async function lookAround(page) {
    await closeSettings(page);
    await page.evaluate(() => { location.hash = '#/'; });
    await expect(page.locator('.widget-pinned-memo').first()).toBeAttached(WAIT);
    await page.waitForTimeout(3000);
    await page.evaluate(() => { location.hash = '#/publish'; });
    await expect(page.locator('#art-list-view')).toBeVisible(WAIT);
    await page.waitForTimeout(3000);
}
async function goHub(page) { // 前の人の本が端末に在る時は、自分で「同期」から進む
    await expect.poll(async () => (await toastsOf(page)).some((t) => t.startsWith('Asayake アカウントにログインしました')), WAIT).toBe(true);
    await applyHub(page);
}

for (const vp of [{ name: 'スマホ 390', viewport: { width: 390, height: 844 }, hasTouch: true }, { name: 'パソコン 1280', viewport: { width: 1280, height: 800 }, hasTouch: false }]) {
    test.describe(vp.name, () => {
        test.describe.configure({ mode: 'parallel' });
        test.use({ viewport: vp.viewport, hasTouch: vp.hasTouch });

        /** 前の人の控えが、アカウントに1つも入らず、端末の控えに全部残っている */
        const expectKept = async (page, hub, mark) => {
            expect(placesOf(hub, 'A-MEMO'), '拡張のメモが入った所').toEqual([]);
            expect(placesOf(hub, 'A-DRAFT'), '記事の下書きが入った所').toEqual([]);
            const s = await shelfOf(page, mark);
            expect(s, 'よけた控え').not.toBeNull();
            expect(s.items).toMatchObject(controls('A'));
            const now = await keysOf(page);
            expect(JSON.stringify([now[DRAFT], now[MEMO], now[MEMO_BASE], now[DELETES]])).not.toContain('A-');
            expect(now).toMatchObject(LIKES);
        };

        for (const [prev, name] of [['account', '別のアカウント'], ['github', 'GitHub'], ['folder', 'フォルダ']]) {
            test(`前が${name}・端末に本が無い・アカウントが空: 控えは入らない`, async ({ page }) => {
                const { hub } = await prepare(page, { mark: 'none', device: { markTarget: MARK[prev] }, account: 'empty' });
                await putKeys(page, { ...controls('A'), ...LIKES });
                await login(page);
                await expect.poll(() => destination(page).catch(() => null), WAIT).toBe('hub');
                await settle(page);
                await lookAround(page);
                await expectKept(page, hub, MARK[prev]);
                await page.reload(); // 開き直しても出て来ない
                await settle(page);
                await lookAround(page);
                await expectKept(page, hub, MARK[prev]);
            });

            test(`前が${name}・端末に本が在る・アカウントに在る: 控えは入らず、アカウントのファイルも消えない`, async ({ page }) => {
                const { hub } = await prepare(page, { mark: 'none', device: { books: 2, markTarget: MARK[prev] }, account: 'data' });
                hub.seq += 1;
                hub.files.set(ORPHAN_MEMO, { content: '一覧に無い本の読書ノート', etag: `"v${hub.seq}"` });
                const before = ownFiles(hub);
                await putKeys(page, { ...controls('A'), ...LIKES });
                await login(page);
                await goHub(page);
                await settle(page);
                // 保存を1回流す (届いていない削除は、次の保存に載る)
                await star(page, asinOf('B', 2));
                await expect.poll(() => ratingIn(hub, asinOf('B', 2)), WAIT).toBe(4);
                expect(ownFiles(hub), 'アカウントの読書ノートと本棚のファイル').toEqual(before);
                if (await page.locator('#book-detail-pane').isVisible()) await page.keyboard.press('Escape');
                await lookAround(page);
                await expectKept(page, hub, MARK[prev]);
            });

            if (prev !== 'account') test(`前が${name}・空のアカウントに箱で「入れる」: 本人の引っ越しなので下書きとメモも入る。届いていない削除だけをよける`, async ({ page }) => {
                const { hub } = await prepare(page, { mark: 'none', device: { books: 2, markTarget: MARK[prev] }, account: 'empty' });
                await putKeys(page, { ...controls('A'), ...LIKES });
                await login(page);
                await goHub(page);
                await box(page).locator('.cfm-ok').click(WAIT);
                await settle(page);
                expect((await keysOf(page))[DELETES]).toBeUndefined();
                await lookAround(page);
                await expect.poll(() => placesOf(hub, 'A-MEMO'), WAIT).toContain(FILE.memo);
                await expect.poll(() => placesOf(hub, 'A-DRAFT'), WAIT).toContain(FILE.articles);
                expect(Object.keys((await shelfOf(page, MARK[prev])).items)).toEqual([DELETES]);
            });
        }

        test('前が別のアカウント・空のアカウントに箱で「入れる」: 本だけが入り、控えは入らない', async ({ page }) => {
            const { hub } = await prepare(page, { mark: 'none', device: { books: 2, markTarget: MARK.account }, account: 'empty' });
            await putKeys(page, { ...controls('A'), ...LIKES });
            await login(page);
            await goHub(page);
            await box(page).locator('.cfm-ok').click(WAIT);
            await expect.poll(() => text(hub, 'private/library.json').includes(asinOf('X', 2)), WAIT).toBe(true);
            await settle(page);
            await lookAround(page);
            await expectKept(page, hub, MARK.account);
        });

        test('A → B → A: A の下書きとメモは A に戻り、B の物は B に戻る。届いていない削除は捨てる', async ({ page }) => {
            const { hub } = await prepare(page, { mark: 'other', ownBooks: 0, account: 'data' });
            // 読書ノートの書きかけは2つ: A だけが持つ本と、B も持つ本 (番号が同じ)
            const notesA = { ...noteDraft('A', asinOf('A', 2), MARK.account), ...noteDraft('A', asinOf('B', 2), MARK.account) };
            await putKeys(page, { ...controls('A'), ...LIKES, ...notesA });
            await login(page);
            await expect.poll(() => destination(page).catch(() => null), WAIT).toBe('hub');
            await settle(page);
            await lookAround(page);
            await expectKept(page, hub, MARK.account);
            expect(placesOf(hub, 'A-NOTE'), '読書ノートの書きかけが B に入った所').toEqual([]);
            expect(await keysOf(page), '読書ノートの書きかけは端末に残る').toMatchObject(notesA);
            const markB = JSON.parse((await keysOf(page)).virtualBookshelf_syncBase).target;
            // B も、届いていない下書きとメモを残してログアウトする
            await page.goto('about:blank');
            await page.goto('index.html');
            await settle(page);
            await logout(page);
            await putKeys(page, { [DRAFT]: draftOf('B'), [MEMO]: 'B-MEMO', [MEMO_BASE]: JSON.stringify({ v: 1, base: '' }) });
            const filesA = new Map();
            switchAccount(hub, 'A', filesA);
            fillAccount(hub, 'A', 2);
            const shelfFile = 'private/bookshelves/own-b.json';
            hub.files.set(shelfFile, { content: '{"books":[],"later":"後から作られた同じ名前の本棚"}', etag: '"vz"' });
            await login(page);
            await goHub(page);
            await settle(page);
            await lookAround(page);
            await expect.poll(() => placesOf(hub, 'A-MEMO'), WAIT).toContain(FILE.memo);
            await expect.poll(() => placesOf(hub, 'A-DRAFT'), WAIT).toContain(FILE.articles);
            await expect.poll(() => placesOf(hub, 'A-NOTE').map((p) => p.split('__')[0]), { ...WAIT, message: '読書ノートの書きかけは A に届く' }).toEqual([`private/books/${asinOf('A', 2)}`]);
            expect(placesOf(hub, 'B-'), 'B の物が A に入った所').toEqual([]);
            expect(text(hub, shelfFile), '後から作られた本棚のファイル').toContain('後から作られた');
            expect(await shelfOf(page, MARK.account), '戻し終えた控えは消える').toBeNull();
            expect((await shelfOf(page, markB)).items).toMatchObject({ [DRAFT]: draftOf('B'), [MEMO]: 'B-MEMO' });
        });

        test('手引きの見本の形の鍵 (拡張の id:名前) で A → B → A: 決まった3つの頭で始まらない控えも、B に送らず A に戻る', async ({ page }) => {
            const KEY = 'draft-save:count', DATA = 'plugins/draft-save/data/count.json';
            const sample = docExamplePlugins().find((p) => p.id === 'draft-save').plugin;
            const install = (hub) => Object.entries(sample).forEach(([f, content]) => hub.files.set(`plugins/draft-save/${f}`, { content, etag: `"p-${f}"` }));
            const loaded = () => page.evaluate(() => JSON.parse(localStorage.getItem('bookshelf_pluginIds_v1') || '[]')).catch(() => []);
            // A で拡張を動かしてから、届いていない控えを残してログアウトする
            const { hub } = await prepare(page, { mark: 'same', account: 'data' });
            install(hub);
            await login(page);
            await expect.poll(() => destination(page).catch(() => null), WAIT).toBe('hub');
            await expect.poll(loaded, WAIT).toContain('draft-save');
            await settle(page);
            await logout(page);
            await putKeys(page, { [KEY]: '7', 'draft-save:on': '1' });
            const filesA = switchAccount(hub, 'B', new Map());
            fillAccount(hub, 'B', 3);
            install(hub);
            await login(page);
            await goHub(page);
            await settle(page);
            await lookAround(page);
            expect(text(hub, DATA), '前の人の控えが B に届いた').toBe('');
            let now = await keysOf(page);
            expect(now[KEY]).toBeUndefined();
            expect(now['draft-save:on'], '切り替えだけの値は動かさない').toBe('1');
            expect((await shelfOf(page, MARK.account)).items).toMatchObject({ [KEY]: '7' });
            await page.goto('about:blank'); // 記事の一覧を閉じてから、設定へ進む
            await page.goto('index.html');
            await settle(page);
            await logout(page);
            switchAccount(hub, 'A', filesA);
            await login(page);
            await goHub(page);
            await expect.poll(() => text(hub, DATA), WAIT).toBe('{"count":7}');
            await settle(page);
            expect(await shelfOf(page, MARK.account), '戻し終えた控えは消える').toBeNull();
            now = await keysOf(page);
            expect(now[KEY], '届いたので、拡張が自分で消した').toBeUndefined();
        });

        test('断って未設定に戻った時は、鍵を1つも動かさない', async ({ page }) => {
            const { hub } = await prepare(page, { mark: 'none', device: { books: 2, markTarget: MARK.account }, account: 'empty' });
            await putKeys(page, { ...controls('A'), ...LIKES });
            await login(page);
            await goHub(page);
            await expect(box(page)).toBeVisible(WAIT);
            const before = await keysOf(page);
            await box(page).locator('.cfm-cancel').click();
            await expect.poll(() => destination(page).catch(() => 'x'), WAIT).toBe(null);
            await settle(page);
            const after = await keysOf(page);
            for (const k of ['bookshelf_sync', 'bookshelf_syncPrev', 'bookshelf_errReport_v1']) { delete before[k]; delete after[k]; }
            expect(after).toEqual(before);
            expect(writesOf(hub)).toBe(0);
        });

        test('開いたままのページで別のアカウントに替わった時: 欄に残った前の人の本文が入らず、読み直すとよける', async ({ page }) => {
            const { hub } = await prepare(page, { mark: 'same', ownBooks: 0, account: 'data' });
            await login(page);
            await expect.poll(() => destination(page).catch(() => null), WAIT).toBe('hub');
            await settle(page);
            await closeSettings(page);
            await page.evaluate(() => { location.hash = '#/'; });
            const card = page.locator('#dashboard-grid .dashboard-widget[data-widget-id^="pinned-memo"]').first();
            await expect(card).toBeVisible(WAIT);
            // ログインが切れたページで、別の人が入り直した形 (接続の控えだけが替わり、ページは開いたまま)
            switchAccount(hub, 'B', new Map());
            fillAccount(hub, 'B', 3);
            await page.evaluate(() => { const c = JSON.parse(localStorage.getItem('bookshelf_sync')); Object.assign(c.hub, { uid: 'uid-b', siteId: 's-b', key: 'hk_b', email: 'b@example.com' }); localStorage.setItem('bookshelf_sync', JSON.stringify(c)); });
            await writePinnedMemo(page, card, 'A-MEMO');
            await expect.poll(async () => (await keysOf(page))[MEMO], WAIT).toBe('A-MEMO');
            await page.waitForTimeout(4000);
            expect(placesOf(hub, 'A-MEMO'), '読み直す前').toEqual([]);
            await page.reload();
            await settle(page);
            await lookAround(page);
            expect(placesOf(hub, 'A-MEMO'), '読み直した後').toEqual([]);
            expect((await shelfOf(page, MARK.account)).items[MEMO]).toBe('A-MEMO');
        });

        for (const [mark, name] of [['same', '同じアカウントに入り直した人'], ['none', '印の無い人']]) {
            test(`${name}: 控えを1つも動かさない`, async ({ page }) => {
                await prepare(page, { mark, device: { books: 1 }, ownBooks: 1, account: 'empty' });
                // 拡張と記事の画面が動くと中身は変わるので、動かす相手の無い鍵で見る
                const mine = { 'plugin-someone:memo': '自分の控え', bookshelf_someone_v1: '{"a":1}', ...LIKES };
                await putKeys(page, mine);
                await login(page);
                if (mark === 'none') await box(page).locator('.cfm-ok').click(WAIT);
                await expect.poll(() => destination(page).catch(() => null), WAIT).toBe('hub');
                await settle(page);
                const now = await keysOf(page);
                expect(now).toMatchObject(mine);
                expect(Object.keys(now).filter((k) => k.startsWith(SHELF) || k === 'bookshelf_keysOwner_v1')).toEqual([]);
            });
        }

        test('容量がいっぱいでよけられない時: 鍵は全部残り、何も送らず、保存先を決めずに知らせる', async ({ page }) => {
            const { hub } = await prepare(page, { mark: 'none', device: { markTarget: MARK.account }, account: 'empty' });
            await putKeys(page, { ...controls('A'), ...LIKES });
            await page.addInitScript((head) => {
                const set = Storage.prototype.setItem;
                Storage.prototype.setItem = function (k, v) { if (String(k).startsWith(head)) throw new DOMException('full', 'QuotaExceededError'); return set.call(this, k, v); };
            }, SHELF);
            await login(page);
            await expect.poll(async () => (await toastsOf(page)).some((t) => t.startsWith('端末の空き容量が足りない')), { ...WAIT, intervals: [100] }).toBe(true);
            await page.waitForTimeout(300); // 前の状態へ戻すための読み直しの後に、見えている
            await expect(page.locator('.toast', { hasText: '端末の空き容量が足りない' }).first()).toBeVisible();
            await settle(page);
            expect(await destination(page)).toBe(null);
            expect(await keysOf(page)).toMatchObject({ ...controls('A'), ...LIKES });
            expect(writesOf(hub)).toBe(0);
        });

        test('選ぶ窓が出ている間に、拡張が前の人の本文とアカウントの本文を混ぜない', async ({ page }) => {
            const { hub } = await prepare(page, { mark: 'none', device: { books: 2, markTarget: MARK.account }, account: 'data' });
            hub.seq += 1;
            hub.files.set(FILE.memo, { content: JSON.stringify({ v: 1, text: 'B-MEMO', at: '2026-12-01T00:00:00.000Z' }), etag: `"v${hub.seq}"` });
            await putKeys(page, { ...controls('A'), ...LIKES, virtualBookshelf_pendingSync: '1' });
            await login(page);
            await goHub(page);
            const win = page.locator('#load-conflict-dialog');
            await expect(win).toBeVisible(WAIT);
            await page.waitForTimeout(5000);
            expect((await keysOf(page))[MEMO], '窓の間の端末の本文').toBe('A-MEMO');
            await win.locator('.cfm-remote').click();
            await settle(page);
            await lookAround(page);
            await expectKept(page, hub, MARK.account);
            expect((await keysOf(page))[MEMO]).toBe('B-MEMO');
            expect(JSON.parse(text(hub, FILE.memo)).text).toBe('B-MEMO');
        });
    });
}
